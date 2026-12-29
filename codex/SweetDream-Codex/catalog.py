"""Build private, navigable descriptions from a user-selected set of local roots. No network, model, or search."""
from __future__ import annotations
from pathlib import Path
import zlib,lzma
import argparse,collections,hashlib,json,os,re,sys,time,uuid,html,io,zipfile,posixpath
from urllib.parse import quote,unquote
from itertools import islice
from contextlib import contextmanager,ExitStack

VERSION=1
RENDER=2
DATA=Path(__file__).resolve().parents[2]/'data'
KEY=re.compile(r'[0-9a-f]{64}')
TYPES={'正文','结构','指向','附属','空件','待概括'}
DENY=re.compile(r'(?i)(?:sk-|github_pat_|gh[pousr]_|glpat-|xox[baprs]-|AKIA|AIza|sd8_)[\w.-]{6,}|BEGIN [^\n]*PRIVATE KEY|(?:password|passwd|token|cookie|authorization|api[_ -]?key|secret|密码|密钥|令牌)["\x27]?\s*[:=：]|bearer\s+\S{4,}')
CONTROL=re.compile(r'[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069\ud800-\udfff]')
def check(expr,message='目录文件校验失败'):
    if not expr: raise ValueError(message)
def pack(o):
    return json.dumps(o,sort_keys=True,ensure_ascii=False,separators=(',',':'))
def sha(b):return hashlib.sha256(b).hexdigest()
def regular(p):
    check(p.is_file() and not linked(p),'文件不可用或为链接')
    return p
def linked(p):
    return p.is_symlink() or (hasattr(p,'is_junction') and p.is_junction()) or bool(getattr(p.lstat(),'st_file_attributes',0)&0x400)
def clean_dir(p,create=False):
    check(p.is_absolute() and '..' not in p.parts,'请提供本机绝对目录')
    for x in reversed((p,*p.parents)):
        if x.exists() or x.is_symlink():check(x.is_dir() and not linked(x),'目录不应包含符号链接或联接')
        elif create:x.mkdir()
        else:raise FileNotFoundError(x)
    return p
@contextmanager
def stable_file(p):
    with regular(p).open('rb') as f:
        before=os.fstat(f.fileno())
        yield f,before.st_size
        after=p.stat()
        check(os.path.samestat(before,after) and before.st_size==after.st_size and
              before.st_mtime_ns==after.st_mtime_ns,'读取中原件发生变化')
def fingerprint(p):
    with stable_file(p) as (f,size):return hashlib.file_digest(f,'sha256').hexdigest(),size

@contextmanager
def member_reader(root,known):
    # One parent and one nested ZIP, scoped to this scan. Never extract files.
    limit=192*1024*1024
    def opened(stack,source):
        z=stack.enter_context(zipfile.ZipFile(source))
        counts=collections.Counter(z.namelist())
        def entry(name):
            if counts[name]!=1:raise KeyError(name)
            item=z.getinfo(name)
            if item.flag_bits & 1 or item.file_size>limit:raise ValueError
            return item
        return z,entry
    with ExitStack() as parent,ExitStack() as child:
        outer=inner=archive=nested=None
        def read(rel,n):
            nonlocal outer,inner,archive,nested
            path,*names=rel.split('!/')
            if len(names) not in (1,2) or not 0<=n<=limit:return
            if path!=outer:
                child.close()
                parent.close()  # fail the entire scan if the original changed
                outer,archive,inner,nested=path,None,None,None
                file,_=parent.enter_context(stable_file(root/path))
                if hashlib.file_digest(file,'sha256').hexdigest()!=known[path]:return
                file.seek(0)
                try:archive=opened(parent,file)
                except (OSError,ValueError,NotImplementedError,zipfile.BadZipFile):return
            if not archive:return
            try:
                z,entry=archive
                if len(names)==2:
                    if names[0]!=inner:
                        child.close()
                        inner,nested=names[0],None
                        nested=opened(child,io.BytesIO(z.read(entry(inner))))
                    if not nested:return
                    z,entry=nested
                item=entry(names[-1])
                if item.file_size!=n:return
                if n<=65536:return sha(z.read(item))
                with z.open(item) as stream:return hashlib.file_digest(stream,'sha256').hexdigest()
            except (OSError,KeyError,ValueError,NotImplementedError,EOFError,zipfile.BadZipFile,zlib.error,lzma.LZMAError):return
        yield read
def lines(path):
    with regular(path).open('r',encoding='utf-8-sig') as f:
        for line in f:
            if line.strip():yield json.loads(line)
def write(path,data):
    with path.open('x',encoding='utf8',newline='\n') as f:f.write(data)
def walk(root):
    clean_dir(root)
    for p in sorted(root.iterdir(),key=lambda p:p.name):
        if p.name.startswith('.') or p.name in ('node_modules','__pycache__'): continue
        if linked(p):raise ValueError('资料中存在链接，未跟随')
        if p.is_file():yield p
        elif p.is_dir():yield from walk(p)
def math_notes(root):
    # Media in a vault may also belong to unrelated folders. Only count actual
    # embeds/links in this root's notes. Never follow a link outside the root.
    files=list(walk(root))
    used=set()
    media={'.png','.gif','.jpg','.jpeg','.webp','.svg','.avif','.bmp','.tif','.tiff','.mp4','.mov'}
    scoped={p.relative_to(root).as_posix().casefold():p for p in files if p.suffix.lower() in media}
    byname=collections.defaultdict(list)
    for p in scoped.values():byname[p.name.casefold()].append(p)
    for p in files:
        if p.suffix.lower()!='.md':continue
        s=regular(p).read_text('utf-8-sig',errors='replace')
        for match in re.finditer(r'\[\[([^\]\n|#]+)|\]\(\s*<([^>\n]+)>|\]\(\s*([^<\n)>]+)(?:\)|\s+["\x27])|\bsrc=["\x27]([^"\x27]+)',s):
            raw=next(v for v in match.groups() if v)
            link=unquote(re.split(r'[?#]',raw,maxsplit=1)[0]).strip().replace('\\','/').casefold()
            if not link or ':' in link or link.startswith('//'):continue
            local=posixpath.normpath(posixpath.join(p.parent.relative_to(root).as_posix().casefold(),link))
            if link.startswith('/'):local=local.lstrip('/')
            if local=='..' or local.startswith('../'):continue
            target=scoped.get(local)
            if not target and '..' not in link.split('/'):
                target=scoped.get(link)
                if not target and link.startswith(root.name.casefold()+'/'):target=scoped.get(link.split('/',1)[1])
                if not target and match.group(1) and '/' not in link and len(byname[link])==1:target=byname[link][0]
            if target:used.add(target)
    return (p for p in files if p.suffix.lower() not in media or p in used)
def valid_path(path):
    return isinstance(path,str) and not CONTROL.search(path) and '\\' not in path and ':' not in path and not any(t in ('','..','.') for t in path.split('/'))
def caption(c):
    fields={'sha256','summary','method'}
    check(isinstance(c,dict) and set(c) in (fields,fields|{'ref','via'}),'每条需含 sha256、summary 和 method')
    check(KEY.fullmatch(c['sha256']) and c['method'] in TYPES-{'待概括'},'摘要类型或指纹不符')
    if 'ref' in c:
        check(c['method']=='指向' and c['via'] in ('旧名','阅读副本') and KEY.fullmatch(c['ref']) and c['ref']!=c['sha256'],'原件指向不正确')
    s=c['summary']
    check(isinstance(s,str) and s.strip()==s and 4<=len(s)<=96 and not CONTROL.search(s) and not DENY.search(s),'不支持多行、疑似凭据或长度不当的概括')
    check(not re.search(r'(?:适用领域|推荐场景|遇到.*(?:回看|翻阅)|可用于.*领域|何时回看|仅适用于.*领域)',s),'请只写材料内容，避免预判未来用途')
    return c
def scan(spec):
    check(set(spec)=={'version','roots'} and spec['version']==VERSION and isinstance(spec['roots'],list) and spec['roots'],'需要指定来源')
    objs={}; paths={}; defects=[]; sizes={}; inputs={}
    roots={}
    def add(label,rel,digest,n,**extra):
        check(KEY.fullmatch(digest) and isinstance(n,int) and n>=0 and valid_path(rel),'来源路径或指纹不符')
        k=(label,rel)
        check(k not in paths,'存在重复位置')
        paths[k]=digest
        obj=objs.setdefault(digest,{'sha256':digest,'bytes':n,'where':[]})
        check(obj['bytes']==n,'同一指纹对应不同文件长度')
        obj['where'].append({'root':label,'path':rel,**extra})
    for entry in spec['roots']:
        label=entry['label']; typ=entry['format']
        fields={'label','path','format'}
        check(typ in ('snapshot','folder','markdown','math') and
              (set(entry)==fields or (typ in ('folder','markdown') and set(entry)==fields|{'folders'})),'来源配置未知')
        check(re.fullmatch(r'[\w -]{1,48}',label) and label not in roots,'请给来源一个独立短名')
        root=clean_dir(Path(entry['path']))
        roots[label]=str(root)
        if 'folders' in entry:
            # Traverse only named children. Do not enumerate a mixed parent or
            # discover future siblings outside the user's selected scope.
            names=entry['folders']
            check(isinstance(names,list) and names and all(
                valid_path(n) and '/' not in n and not n.startswith('.') and n==n.strip(' .')
                and n.casefold() not in ('node_modules','__pycache__') for n in names)
                and len(set(n.casefold() for n in names))==len(names),'请列出不重复的直接子目录名')
            files=(p for name in sorted(names) for p in walk(root/name))
        elif typ=='snapshot':
            files=[*walk(root/'原始资料'),*walk(root/'研究树'),*sorted(root.glob('*.md'))]
        elif typ=='math':files=math_notes(root)
        else: files=walk(root)
        for p in files:
            if typ=='markdown' and p.suffix.lower()!='.md':continue
            rel=p.relative_to(root).as_posix()
            add(label,rel,*fingerprint(p))
        if typ!='snapshot':continue
        raw=clean_dir(root/'检索数据')
        known={o['path']:o['sha256'] for o in lines(raw/'原件清单.jsonl')}
        # No extraction or execution. Bind a package member only to its unchanged parent.
        for rel,digest in known.items():
            # A historical snapshot can include archived dotfiles. Never discover
            # hidden vault settings or backups outside the explicit manifest.
            check(valid_path(rel) and rel.startswith('原始资料/'))
            if (label,rel) not in paths and (root/rel).is_file():
                clean_dir((root/rel).parent)
                add(label,rel,*fingerprint(root/rel))
            if paths.get((label,rel))!=digest:defects.append([label,rel,'清单与原件不一致'])
        with member_reader(root,known) as extra_member:
            # Group only the I/O, never the returned order or attribution.
            records=iter(lines(raw/'证据包成员清单.jsonl'))
            while batch:=list(islice(records,1024)):
                rows=[]
                for rel,mode,n,*tail in batch:
                    container=rel.split('!/',1)[0]
                    check(container in known and '!/' in rel and valid_path(rel))
                    if paths.get((label,container))==known[container]:
                        rows.append([rel,mode,n,tail[0] if tail else None])
                for row in sorted((r for r in rows if not r[3]),key=lambda r:r[0].rsplit('!/',1)[0]):
                    row[3]=extra_member(row[0],row[2])
                    if row[3]:row[1]='container' if row[0].lower().endswith('.zip') else 'additional'
                for rel,mode,n,key in rows:
                    if key:add(label,rel,key,n,member=mode)
                    else:defects.append([label,rel,mode,n])
        corpus=raw/'语料.jsonl'
        h=hashlib.sha256()
        seq=0
        with regular(corpus).open('rb') as f:
            for line in f:
                h.update(line);seq+=1
                r=json.loads(line)
                rel=r['source']
                digest=paths.get((label,rel))
                if not digest or r['document_id']!='gap-'+digest[:24]:
                    if not defects or defects[-1][:2]!=[label,rel]:defects.append([label,rel,'语料版本不一致'])
                    continue
                doc=objs[digest]
                if 'corpus' not in doc:
                    doc['corpus']={'id':r['document_id'],'first':seq,'last':seq,'root':label}
                else:
                    check(doc['corpus']['last']+1==seq and doc['corpus']['root']==label,'语料段落不连续')
                    doc['corpus']['last']=seq
        inputs[label]={'sha256':h.hexdigest(),'chunks':seq,'files':len(known)}
    positions={r:i for i,r in enumerate(roots)}
    for item in objs.values():
        item['where'].sort(key=lambda e:('member' in e,positions[e['root']],e['path']))
    sizes.update(collections.Counter(k[0] for k in paths))
    return objs,roots,defects,inputs,sizes

def source(c,roots):
    p=c['path'].split('!/',1)[0]
    return (Path(roots[c['root']])/p).as_uri()
def plain(s):
    return html.escape(re.sub(r'([\\\[\]*\x60$]|(?<!\w)_|_(?!\w))',r'\\\1',s),quote=False).replace('|','\\|')
def short(s,n=58):
    if len(s)<=n:return s
    return s[:max(n-36,8)]+'…'+s[-32:]
def label_for(c):
    path=c['path']
    name=path.split('/')[-1]
    if re.fullmatch('[0-9a-f]{32,}(?:\\.md)?',name):name='材料 '+name[:12]
    return short(name)
def row(item,roots,book,location=None):
    c=location or item['where'][0]
    link=source(c,roots)
    tag={'正文':'','结构':'〔结构〕','指向':'〔转引〕','附属':'〔附件〕','空件':'〔空件〕','待概括':'〔待概括〕'}[item['method']]
    alias=len(item['where'])-1
    alias=f' · 另 {alias} 处' if alias else ''
    at=item['sha256'][:14]
    if location is not None:
        alias=' · [同版条目](../条目/'+quote(book[item['sha256']])+')'
    if item.get('ref') in book and item['method']=='指向':
        tag='〔'+item['via']+'〕'
        key=item['ref']
        alias+=' · [原件 '+key[:14]+'](../条目/'+quote(book[key])+')'
    target='包内 · ' if 'member' in c else ''
    find=f' · 语料 {item["corpus"]["first"]}–{item["corpus"]["last"]}' if 'member' in c and 'corpus' in item else ''
    return f'- [{target}{plain(label_for(c))}]({link})　{tag}{plain(item["summary"])}　`{at}`{find}{alias}'
def page(path,title,body):
    write(path,'# '+title+'\n\n'+body.strip()+'\n')
def jsonlines(items):
    return ''.join(pack(x)+'\n' for x in items)
def rendered(dst):
    # Only our own Markdown, maps and statistics. Nothing is read from a manifest path.
    return {p.relative_to(dst).as_posix():fingerprint(p)[0] for p in walk(dst) if p!=dst/'校验.json'}
def intact(dst):
    try:
        return json.loads(regular(dst/'校验.json').read_text('utf8'))==rendered(dst)
    except (OSError,ValueError):return False
def generate(dst,objs,roots,defects,inputs,sizes,edition):
    totals=collections.Counter(o['method'] for o in objs.values())
    pending=[item for item in objs.values() if item['method']=='待概括']
    stats={'version':VERSION,'id':edition,'files':sum(sizes.values()),'unique':len(objs),'methods':dict(totals),'sources':dict(sizes),
           'unresolved':len(defects),'inputs':inputs,'documents':sum('corpus' in x for x in objs.values())}
    write(dst/'统计.json',json.dumps(stats,ensure_ascii=False,indent=2)+'\n')
    write(dst/'位置.jsonl',jsonlines(objs[k] for k in sorted(objs)))
    write(dst/'待概括.jsonl',jsonlines(pending))
    write(dst/'未展开.jsonl',jsonlines(defects))
    write(dst/'来源.json',pack(roots)+'\n')
    directory=dst/'条目';directory.mkdir()
    intro=[
      '一句话只描述原件留下的内容。它可能是当时的主张、反例或未决条件，后来可另有解释。来源和页码只管定位，任何词都可以跨页查。',
      '每份内容按指纹列一次，同版副本共用描述。点题名打开原件或外层压缩包。行尾的短号在 [位置清单](位置.jsonl) 中对应所有原件位置。包内条目的语料行号指向原库的 `检索数据/语料.jsonl`，文件夹和原文见 [来源](来源.json)。',
      '〔结构〕描述脚本、清单或数据的实际字段。〔转引〕是旧名或派生页。〔附件〕只说明可定位的附件和容器。〔空件〕没有正文。无前缀的条目依据文字内容概括，引用前仍需核读原件。',
      f'已对应 {len(objs):,} 份不同内容、{sum(sizes.values()):,} 个位置。另有 [未展开记录](未展开.jsonl) {len(defects)} 条，[待概括](待概括.jsonl) {len(pending)} 条。',
      '## 按来源翻阅','页内按原路径排列。以下是同一份目录的不同来源入口，复用件仍列出本库自己的位置。']
    # The original is indexed once. A separate set of local pages lets users
    # browse their own copies from any root, even a completely mirrored vault.
    maps=dst/'同版'
    maps.mkdir()
    book={}
    blocks=[]
    buckets={root:([],[]) for root in roots}
    for obj in objs.values():
        first,*copies=obj['where']
        buckets[first['root']][0].append(obj)
        for loc in copies:buckets[loc['root']][1].append((obj,loc))
    for n,(root,(picks,aliases)) in enumerate(buckets.items(),1):
        name=f'{n:02d}-{root}'
        picks.sort(key=lambda o:o['where'][0]['path'])
        aliases.sort(key=lambda pair:pair[1]['path'])
        for j,o in enumerate(picks):book[o['sha256']]=f'{name}-{j//60+1:03d}.md'
        blocks.append((name,root,picks,aliases))
    for name,root,picks,aliases in blocks:
        links=[]
        for folder,records in [(directory,[(o,None) for o in picks]),(maps,aliases)]:
            if not records:continue
            kind='条目' if folder==directory else '同版'
            links+=['',f'## {kind}','']
            for start in range(0,len(records),60):
                block=records[start:start+60]
                num=start//60+1
                link=f'{name}-{num:03d}.md'
                title=f'{root} · {kind} · {start+1}–{start+len(block)}'
                ends=[plain(short(label_for(c or o['where'][0]),42)) for o,c in (block[0],block[-1])]
                links.append(f'- [{start+1}–{start+len(block)}]({kind}/{quote(link)})　{ends[0]} 至 {ends[1]}')
                nav=['[全部来源](../_index.md)','[本组页码](../'+quote(name)+'.md)']
                if start:nav.append('[上一页]('+quote(f'{name}-{num-1:03d}.md')+')')
                if start+60<len(records):nav.append('[下一页]('+quote(f'{name}-{num+1:03d}.md')+')')
                page(folder/link,title,' · '.join(nav)+'\n\n'+'\n'.join(row(o,roots,book,c) for o,c in block))
        page(dst/(name+'.md'),root,'[全部来源](_index.md)\n\n'+'\n'.join(links))
        intro.append(f'- [{root}]({quote(name)}.md)　{len(picks)+len(aliases):,} 个位置，其中 {len(aliases):,} 个与其他位置同版')
    intro+=['## 查阅','可用编辑器在「条目」文件夹全文查找，或用 Codex 原生工具搜索。各组的「同版」页只提供另一处打开方式，无需重复检索。旧名和阅读副本链接到原件所在页，可在该页查找原件短号。同一来源的多个入口不代表多份独立证据。',
            'SD 自己的笔记按课题独立保存，'+chr(96)+'dream_memory'+chr(96)+' 的 '+chr(96)+'view="index"'+chr(96)+' 可逐页查看。不同资料的访问范围各自保留。']
    page(dst/'_index.md','SweetDream 研究目录','\n\n'.join(intro))
    write(dst/'校验.json',pack(rendered(dst))+'\n')
    return stats

def published(live):
    return json.loads(regular(clean_dir(live)/'统计.json').read_text('utf8')) if live.exists() else {}
def edition_id(spec,objs,defects,inputs):
    return sha(pack([VERSION,RENDER,spec,objs,defects,inputs]).encode())
def build_stage(folder,objs,roots,defects,inputs,sizes,edition):
    stage=folder/('incoming-'+uuid.uuid4().hex)
    stage.mkdir()
    generate(stage,objs,roots,defects,inputs,sizes,edition)
    check(sum(1 for _ in lines(stage/'位置.jsonl'))==len(objs))
    for name,num in [('条目',len(objs)),('同版',sum(sizes.values())-len(objs))]:
        check(sum(1 for p in (stage/name).glob('*.md') for s in p.read_text('utf8').splitlines() if s.startswith('- ['))==num)
    check(intact(stage),'目录页校验未通过')
    return stage

@contextmanager
def lock(path):
    with path.open('x',encoding='ascii') as f:f.write(str(os.getpid()))
    try:yield
    finally:path.unlink(missing_ok=True)
def run(data,operation,source=None,changes=None):
    check(operation in {'build','check'})
    folder=data/'catalog'
    live=folder/'current'
    cfg=folder/'sources.json'
    if not cfg.exists():
        check(source is not None and operation=='build','第一次构建请指定 --sources')
        cfg=source
    else:check(source is None,'已有本机来源，未重置')
    spec=json.loads(regular(cfg).read_text('utf-8-sig'))
    if live.exists():clean_dir(live)
    elif operation=='check':raise ValueError('本机尚无已建目录')
    if folder.exists():clean_dir(folder)
    # Capture before reading the previous captions, not after the slow source scan.
    current=published(live)
    prior={}
    if live.exists():
        for entry in lines(live/'位置.jsonl'):
            key=entry['sha256']
            check(key not in prior,'上次目录存在重复记录')
            prior[key]=entry
    objs,roots,defects,inputs,sizes=scan(spec)
    for root in roots.values():
        p=Path(root).resolve()
        check(not (folder.resolve().is_relative_to(p) or p.is_relative_to(folder.resolve())),'来源与目录不能相互嵌套')
    approved={}
    for key,entry in prior.items():
        if entry['method']!='待概括' or 'ref'in entry:
            c={k:entry[k] for k in ['sha256','summary','method','ref','via'] if k in entry}
            if 'ref'in entry:c['method']='指向'
            approved[key]=caption(c)
    edited=0
    seen=set()
    if changes:
        for entry in lines(changes):
            previous=entry.pop('previous',None)
            item=caption(entry);key=item['sha256']
            check(key in objs and key not in seen,'概括的指纹已失效或在批次内重复')
            seen.add(key)
            old=approved.get(key)
            if old==item:continue
            check((not old and previous is None) or (old and previous==old['summary']),'现有概括已不同，请核对原稿并提供原句 previous')
            approved[key]=item;edited+=1
    check(len({k[:14] for k in objs})==len(objs),'指纹短号冲突')
    for key,item in objs.items():
        item.update(approved.get(key,{'summary':'这个版本尚未概括。','method':'待概括'}))
    for key,item in objs.items():
        if 'ref' not in item:continue
        target=objs.get(item['ref'])
        check(not target or 'ref' not in target,'请直接指向原件，不能串接转引')
        if not target or target['method']=='待概括':
            check(key not in seen,'转引的原件不在当前目录中或还没有概括')
            item.update(method='待概括',summary='旧指向暂时没有可核对的原件概括。')
        else:
            check(key not in seen or item['summary']==target['summary'],'转引句子应与原件概括相同')
            item['summary']=target['summary']
    pending=sum(o['method']=='待概括' for o in objs.values())
    edition=edition_id(spec,objs,defects,inputs)
    info={'version':VERSION,'edition':edition,'locations':sum(sizes.values()),'unique':len(objs),'unresolved':len(defects),'pending':pending,
          'new':len(objs.keys()-prior.keys()),'removed':len(prior.keys()-objs.keys()),'edited':edited}
    same=current.get('id')==edition and prior==objs and (live/'_index.md').is_file() and intact(live)
    if operation=='check' or same:
        # A second builder may have published new captions during scan().
        if same:
            unchanged=published(live)==current and json.loads(regular(cfg).read_text('utf-8-sig'))==spec
            check(unchanged or operation=='check','目录已被另一进程更新')
            same=unchanged
        return {**info,'current':same}
    # Keep previous editions. Write the new edition outside the active search folder, then switch.
    clean_dir(folder,True)
    with lock(folder/'building.lock'):
        check(published(live)==current,'目录已被另一进程更新')
        if (folder/'sources.json').exists():check(json.loads(regular(folder/'sources.json').read_text('utf-8-sig'))==spec,'来源已变化')
        else:write(folder/'sources.json',pack(spec)+'\n')
        suffix=time.strftime('%Y%m%d-%H%M%S')+'-'+uuid.uuid4().hex[:8]
        stage=build_stage(folder,objs,roots,defects,inputs,sizes,edition)
        archive=folder/('previous-'+suffix)
        if live.exists():live.rename(archive)
        try:stage.rename(live)
        except BaseException:
            if archive.exists() and not live.exists():archive.rename(live)
            raise
    return {**info,'current':True}
def main():
    parser=argparse.ArgumentParser(description='本地知识库目录维护。只扫描已配置来源，不运行材料、不请求模型、不上传。')
    parser.add_argument('operation',choices=['check','build'])
    parser.add_argument('--sources',type=Path,help='仅限首次构建，UTF-8 JSON')
    parser.add_argument('--changes',type=Path,help='可选的逐行概括 JSONL，按内容指纹核对')
    args=parser.parse_args()
    try:
        check(args.operation=='build' or (args.sources is None and args.changes is None),'check 只核对现状')
        result=run(DATA,args.operation,args.sources,args.changes)
        print(pack(result))
        return 0 if result['current'] else 2
    except (OSError,ValueError,TypeError,KeyError) as e:
        print('未完成目录操作。'+(str(e) if type(e) is ValueError else type(e).__name__),file=sys.stderr)
        return 1
if __name__=='__main__':raise SystemExit(main())

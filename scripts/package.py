"""Build a local ZIP and checksum. No upload."""
import sys, hashlib, json, zipfile
from pathlib import Path
root = Path(__file__).resolve().parents[1]
target = Path(sys.argv[1]).resolve()
if target == root or root in target.parents:
    raise SystemExit("Choose a destination outside the project")
target.mkdir(parents=True,exist_ok=True)
version = json.loads((root/'package.json').read_text(encoding='utf8'))['version']
dest = target / f'NPUScout-{version}.zip'
allowed = {'.md','.cmd','.py','.js','.sh','.html','.css','.json','.yml'}
with zipfile.ZipFile(dest,'w',zipfile.ZIP_DEFLATED) as z:
    for f in sorted(root.rglob('*')):
        rel = f.relative_to(root)
        if f.is_symlink():
            raise ValueError(rel)
        if not f.is_file() or set(rel.parts)&{'.git','__pycache__','.venv','.pytest_cache','node_modules'} or rel.parts[:2]==('integration','local'):
            continue
        if f.suffix not in allowed and f.name not in ('.gitignore','.gitattributes') and rel.as_posix()!='examples/plog/device-3.log':
            raise ValueError(rel)
        z.write(f,'NPUScout/'+rel.as_posix())
    for name in ('AGENTS.md','INSTALL.md','install.js','update.js','core/update.js','examples/plog/device-3.log'):
        z.getinfo('NPUScout/'+name)
digest = hashlib.sha256(dest.read_bytes()).hexdigest()
dest.with_suffix('.zip.sha256').write_text(digest+'  '+dest.name+'\n',encoding='ascii')
print(dest,digest)

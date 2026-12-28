import {spawnSync} from 'node:child_process'
const r=spawnSync(process.execPath,['install.js','--verify'],{encoding:'utf8',stdio:['inherit','pipe','inherit']})
if(r.status!==0)process.exit(1)
const file=JSON.parse(r.stdout).demo.html
console.log(file)
spawnSync('explorer.exe',[file])

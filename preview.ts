// 生成可离线打开的交互演示。只请求 UI 资源，不读取任何会话。
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { writeFileSync } from 'node:fs'

const input =
  JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'resources/read',
    params: { uri: 'ui://context-lens/panel-v0.1.1.html' },
  }) + '\n'
const raw = execFileSync(
  process.execPath,
  [fileURLToPath(new URL('./plugins/context-viewer/server.ts', import.meta.url))],
  { input, encoding: 'utf8' },
)
const html = JSON.parse(raw).result.contents[0].text
const demo = `const t=Date.now(), k=60000
const requests=[27200,31135,43065,59401,76209,112873,151753,208766,17530,22370,42351,48613,63493,75015,83312,96872,109711,119808]
.map((used,i,all)=>({index:i+1,at:t-(17-i)*2*k,turn:1+Math.floor(i/3),used,delta:i?used-all[i-1]:null,
  input:used-1200,output:1200,cached:Math.round(used*0.82),reasoning:312}))
window.contextLensDemo={
 state:'ready',at:t,model:'GPT-5.x',used:119808,window:259200,
 requests,compactions:[{at:t-19*k,before:208766,after:17530}],
 total:requests.reduce((total,r)=>{for(const key of Object.keys(total))total[key]+=r[key];return total},{input:0,output:0,cached:0,reasoning:0}),
 limits:[{minutes:300,percent:20,reset:t+156*k,at:t},{minutes:10080,percent:49,reset:t+5040*k,at:t}],
 parts:Object.entries({conversation:45200,tools:32600,instructions:15300,agents:10800,skills:9600,other:6308}).map(([key,tokens])=>({key,tokens})),
 agents:[{name:'项目规则',tokens:5200},{name:'开发规范',tokens:3800},{name:'本机约定',tokens:1800}],
 skills:['code-review','ui-design','build','unit-test','debug','release'].map((name,i)=>({name,tokens:2000-200*i})),
 duplicates:0,repeatedRules:0,largeTools:2
}`
const file = process.argv[2] || 'context-lens-demo.html'
writeFileSync(
  file,
  html.replace('/* DEMO */', () => demo),
  { flag: 'wx' },
)
console.log('已生成 ' + file)

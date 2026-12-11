const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require('node:path').join(__dirname,'../content.js'),'utf8');
const SECRET = 'abcdef0123456789abcdef0123456789';
const example = require('../config.example.json');
const defaults = {...example, connectors: {...example.connectors, docs:{name:'Docs App',model:null}, notes:{name:'Notes App',model:null}, search:{name:'Search App',model:null}}};
function page({connector='Clodex', offered='Clodex', selected=null, approved=true, draft='', query='hello', canSend=true, switchWorks=true, losesSelection=false, model='Hydrogen', reasoning='Low', modelWorks=true, reasoningWorks=true, closeOnChoice=true, hideModel=false, triggerIcon=false, detachedTrigger=false, exposeEffort=false, wrongEffortOnClose=false, restartAllowed=false, exitWorks=true, dirtyDev=false, accountIndex=1, approvedAccount=accountIndex, connectorNames=Object.values(defaults.connectors).map(x=>x.name), policy=connector===null?defaults.normal.model:Object.values(defaults.connectors).find(x=>x.name===connector)?.model??null}={}) {
  let time=0, clicks=0, sends=[], warnings=[], modelActions=[], menuOpen=false, sequence=[], exited=false, restarts=0;
  const dev=connector!==null;
  const url=new URL(`https://gemini.google.com/u/${accountIndex}/${dev?'devmode':'app'}${dev&&!dirtyDev?'':`?q=${encodeURIComponent(query)}&autosend=${SECRET}`}`);
  let dialog=dev && !selected;
  class El {
    constructor(label='', children=[]) { this.innerText=label;this.textContent=label;this.children=children;for(const c of children)c.parentElement=this; }
    getClientRects(){return [1]}; getBoundingClientRect(){return {top:40}}; getAttribute(){return null}; closest(){return null}; contains(other){return this.children.includes(other)}; querySelectorAll(){return []}; focus(){}; dispatchEvent(){};
  }
  class TextArea extends El {get value(){return draft} set value(v){draft=v;sequence.push("fill")}}
  const title=new El('Developer Mode'), selection=new El(), option=new El(offered), heading=new El('Choose an app');
  Object.defineProperty(selection,'innerText',{get(){return selected || ''}});
  const header=new El('',[title,selection]);
  header.querySelectorAll=()=>[selection];
  const modal=new El('',[heading,option]);
  modal.querySelectorAll=selector=>selector.startsWith('button,')?[option]:[heading,option];
  option.click=()=>{clicks++;if(switchWorks){selected=offered;dialog=false}};
  const prompt=new TextArea();const send=new El('Send message');send.click=()=>{sequence.push('send');sends.push({draft,selected,model,reasoning,at:time})};
  const trigger=new El();
  Object.defineProperty(trigger,'innerText',{get(){return model+(exposeEffort&&model==='Neon'?' '+reasoning:'')+(triggerIcon?' expand_more':'')}});
  if(detachedTrigger) trigger.getAttribute=key=>key==='aria-label'?'Switch model':null;
  trigger.click=()=>{menuOpen=!menuOpen;modelActions.push('menu')};
  const neon=new El('Deeper analysis 4 Neon'), high=new El('High Extra thorough'), medium=new El('Medium Balanced depth'), hydrogen=new El('Quick response 4 Hydrogen'), low=new El('Low Fast');
  hydrogen.getAttribute=key=>key==='aria-checked'?String(model==='Hydrogen'):null;
  hydrogen.click=()=>{modelActions.push('Hydrogen');if(modelWorks){model='Hydrogen';if(closeOnChoice)menuOpen=false}};
  low.getAttribute=key=>key==='aria-checked'?String(reasoning==='Low'):null;
  low.click=()=>{modelActions.push('Low');if(reasoningWorks){reasoning='Low';if(closeOnChoice)menuOpen=false}};
  neon.getAttribute=key=>key==='aria-checked'?String(model==='Neon'):null;
  high.getAttribute=key=>key==='aria-checked'?String(reasoning==='High'):null;
  medium.getAttribute=key=>key==='aria-checked'?String(reasoning==='Medium'):null;
  medium.click=()=>{modelActions.push('Medium');if(reasoningWorks){reasoning=wrongEffortOnClose?'Low':'Medium';if(closeOnChoice)menuOpen=false}};
  neon.click=()=>{modelActions.push('Neon');if(modelWorks){model='Neon';reasoning='Low';if(closeOnChoice)menuOpen=false}};
  high.click=()=>{modelActions.push('High');sequence.push('High');if(reasoningWorks){reasoning=wrongEffortOnClose?'Low':'High';if(closeOnChoice)menuOpen=false}};
  const modelMenu=new El('',[neon,high,medium,hydrogen,low]);modelMenu.querySelectorAll=()=>[neon,high,medium,hydrogen,low];
  const wrapper=new El('',[prompt,send,trigger]);wrapper.querySelectorAll=selector=>selector.startsWith('button,')?(hideModel||detachedTrigger?[]:[trigger]):canSend?[send]:[];
  const exit=new El();
  exit.click=()=>{sequence.push("exit-devmode");if(exitWorks){exited=true;selected=null;dialog=false;url.pathname="/u/"+accountIndex+"/app"}};
  const document={querySelectorAll(selector){
    if(selector==='button[aria-label="Exit Developer Mode"]')return dev&&!exited?[exit]:[];
    if(selector.startsWith('button,') && detachedTrigger)return [trigger];
    if(selector.startsWith('[role="menu"]'))return menuOpen?[modelMenu]:[];
    if(selector.startsWith('[role="dialog"]'))return dialog?[modal]:[];
    if(selector.startsWith('h1'))return selected && !(losesSelection && time>=950)?[title]:[];
    if(selector.startsWith('rich-textarea'))return [prompt];return [];
  }};
  const window={};
  const context=vm.createContext({window,location:url,document,URL,HTMLTextAreaElement:TextArea,Event:class{},getComputedStyle:()=>({visibility:'visible',display:'block',cursor:'pointer'}),chrome:{runtime:{sendMessage:async(message)=>{if(message.type==="autosend-restart-devmode"){restarts++;sequence.push("restart-devmode");return {ok:true}}return {approved,query,connector,restartAllowed,accountIndex:approvedAccount,connectorNames,model:policy}}}},console:{warn:msg=>warnings.push(msg)},Date:class extends Date{static now(){return time}},setTimeout(fn,ms){time+=ms;setImmediate(fn)}});
  return {clicks:()=>clicks,restarts:()=>restarts,sends,warnings,modelActions,sequence,getDraft:()=>draft,async execute(){vm.runInContext(source,context);await new Promise(r=>setTimeout(r,35))}};
}
test('selects Clodex then sends once after selection settles',async()=>{const p=page();await p.execute();assert.equal(p.clicks(),1);assert.equal(p.sends.length,1);assert.equal(p.sends[0].selected,'Clodex');assert.ok(p.sends[0].at>=800);await p.execute();assert.equal(p.sends.length,1)});
test('works with each requested connector',async()=>{for(const connector of ['Docs App','Notes App','Search App']){const p=page({connector,offered:connector});await p.execute();assert.equal(p.sends[0]?.selected,connector)}});
test('normal Gemini sends without developer mode',async()=>{const p=page({connector:null});await p.execute();assert.equal(p.sends.length,1);assert.equal(p.clicks(),0)});
test('fails closed when the requested connector is unavailable or not selected',async()=>{for(const settings of [{offered:'Search App'},{switchWorks:false},{selected:'Search App'},{losesSelection:true}]){const p=page(settings);await p.execute();assert.equal(p.sends.length,0)}});
test('never overwrites or sends unrelated drafts',async()=>{const p=page({draft:'unrelated'});await p.execute();assert.equal(p.sends.length,0)});
test('never sends without approval or an enabled send button',async()=>{for(const settings of [{approved:false},{canSend:false}]){const p=page(settings);await p.execute();assert.equal(p.sends.length,0)}});

test('Clodex switches Hydrogen to Neon and Low to High before sending',async()=>{const p=page();await p.execute();assert.equal(p.sends.length,1);assert.equal(p.sends[0].model,'Neon');assert.equal(p.sends[0].reasoning,'High');assert.deepEqual(p.modelActions.filter(a=>a!=='menu'),['Neon','High'])});
test('Clodex verifies existing Neon High without changing choices',async()=>{const p=page({model:'Neon',reasoning:'High'});await p.execute();assert.equal(p.sends.length,1);assert.deepEqual(p.modelActions,['menu','menu'])});
test('Clodex handles menu staying open after selection',async()=>{const p=page({closeOnChoice:false});await p.execute();assert.equal(p.sends[0]?.reasoning,'High')});
test('Clodex fails closed when model or reasoning cannot be verified',async()=>{for(const config of [{modelWorks:false},{reasoningWorks:false},{hideModel:true}]){const p=page(config);await p.execute();assert.equal(p.sends.length,0)}});
test('other connectors never touch model picker',async()=>{for(const connector of ['Docs App','Notes App','Search App']){const p=page({connector,offered:connector});await p.execute();assert.equal(p.sends.length,1);assert.equal(p.sends[0].model,'Hydrogen');assert.equal(p.sends[0].reasoning,'Low');assert.deepEqual(p.modelActions,[])}});

test('normal Gemini forces Neon Medium without selecting an app',async()=>{const p=page({connector:null,model:'Hydrogen',reasoning:'High'});await p.execute();assert.equal(p.sends.length,1);assert.equal(p.sends[0].model,'Neon');assert.equal(p.sends[0].reasoning,'Medium');assert.equal(p.clicks(),0);assert.deepEqual(p.modelActions.filter(a=>a!=='menu'),['Neon','Medium'])});
test('normal Gemini verifies existing Neon Medium',async()=>{const p=page({connector:null,model:'Neon',reasoning:'Medium'});await p.execute();assert.equal(p.sends.length,1);assert.deepEqual(p.modelActions,['menu','menu'])});
test('normal Gemini fails closed if Medium cannot be confirmed',async()=>{const p=page({connector:null,reasoningWorks:false});await p.execute();assert.equal(p.sends.length,0)});

test('normal Gemini recognizes model trigger with Material icon text',async()=>{const p=page({connector:null,triggerIcon:true});await p.execute();assert.equal(p.sends[0]?.reasoning,'Medium')});
test('normal Gemini leaves the exact filled draft on model detection failure',async()=>{const p=page({connector:null,hideModel:true});await p.execute();assert.equal(p.getDraft(),'hello');assert.equal(p.sends.length,0)});
test('rejected navigation does not fill a draft',async()=>{const p=page({connector:null,approved:false});await p.execute();assert.equal(p.getDraft(),'');assert.equal(p.sends.length,0)});

test('locates a separate toolbar via Switch model accessibility label',async()=>{const p=page({connector:null,detachedTrigger:true});await p.execute();assert.equal(p.sends[0]?.reasoning,'Medium')});

test('Neon Low to Medium opens the model menu exactly once',async()=>{const p=page({connector:null,model:'Neon'});await p.execute();assert.equal(p.sends[0]?.reasoning,'Medium');assert.deepEqual(p.modelActions,['menu','Medium'])});
test('Neon Low to High opens the model menu exactly once',async()=>{const p=page({model:'Neon'});await p.execute();assert.equal(p.sends[0]?.reasoning,'High');assert.deepEqual(p.modelActions,['menu','High'])});
test('explicit Neon Medium composer label skips the menu altogether',async()=>{const p=page({connector:null,model:'Neon',reasoning:'Medium',exposeEffort:true});await p.execute();assert.equal(p.sends[0]?.reasoning,'Medium');assert.deepEqual(p.modelActions,[])});
test('explicit Neon Medium label after selection avoids reopening',async()=>{const p=page({connector:null,model:'Neon',exposeEffort:true});await p.execute();assert.equal(p.sends[0]?.reasoning,'Medium');assert.deepEqual(p.modelActions,['menu','Medium'])});
test('does not send when collapsed composer contradicts clicked effort',async()=>{const p=page({connector:null,model:'Neon',exposeEffort:true,wrongEffortOnClose:true});await p.execute();assert.equal(p.sends.length,0);assert.deepEqual(p.modelActions,['menu','Medium'])});
test('switching from Hydrogen still reopens if selecting Neon closes the menu',async()=>{const p=page({connector:null,model:'Hydrogen'});await p.execute();assert.equal(p.sends[0]?.reasoning,'Medium');assert.deepEqual(p.modelActions,['menu','Neon','menu','Medium'])});

test('Clodex selects model before filling plain original prompt',async()=>{const p=page();await p.execute();assert.deepEqual(p.sequence,['High','fill','send']);assert.equal(p.sends[0]?.draft,'hello')});
test('restored app exits and requests a single clean restart, without sending',async()=>{const p=page({selected:'Clodex',restartAllowed:true});await p.execute();assert.deepEqual(p.sequence,['exit-devmode','restart-devmode']);assert.equal(p.restarts(),1);assert.equal(p.sends.length,0)});
test('restored app after restart does not send or restart again',async()=>{const p=page({selected:'Clodex'});await p.execute();assert.equal(p.sends.length,0);assert.equal(p.restarts(),0)});
test('dirty developer document never fills or sends',async()=>{const p=page({dirtyDev:true});await p.execute();assert.equal(p.sends.length,0);assert.equal(p.clicks(),0);assert.equal(p.getDraft(),'')});
test('manual clean developer entry without approval is untouched',async()=>{const p=page({approved:false});await p.execute();assert.equal(p.clicks(),0);assert.equal(p.sends.length,0)});
test('normal Gemini keeps original prompt without a mention',async()=>{const p=page({connector:null});await p.execute();assert.deepEqual(p.sequence,['fill','send']);assert.equal(p.sends[0].draft,'hello')});

test('custom connector name and account index work without source changes',async()=>{const p=page({connector:'Team App',offered:'Team App',connectorNames:['Team App'],accountIndex:0,policy:null});await p.execute();assert.equal(p.sends[0]?.selected,'Team App')});
test('mismatched approved account cannot send',async()=>{const p=page({accountIndex:0,approvedAccount:1});await p.execute();assert.equal(p.sends.length,0)});
test('normal shortcut may preserve model and effort',async()=>{const p=page({connector:null,policy:null,model:'Hydrogen',reasoning:'Low'});await p.execute();assert.equal(p.sends[0]?.model,'Hydrogen');assert.deepEqual(p.modelActions,[])});
test('can select a different model without changing reasoning explicitly',async()=>{const p=page({connector:null,model:'Neon',reasoning:'High',policy:{name:'Hydrogen',label:'Quick response',subtitle:'4 Hydrogen',effort:null,effortSubtitle:''}});await p.execute();assert.equal(p.sends[0]?.model,'Hydrogen');assert.deepEqual(p.modelActions,['menu','Hydrogen'])});
test('can select Low reasoning through the configured policy',async()=>{const p=page({connector:null,model:'Neon',reasoning:'High',policy:{...defaults.normal.model,effort:'Low',effortSubtitle:'Fast'}});await p.execute();assert.equal(p.sends[0]?.reasoning,'Low');assert.deepEqual(p.modelActions,['menu','Low'])});

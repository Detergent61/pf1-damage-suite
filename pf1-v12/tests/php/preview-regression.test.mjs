import { readFileSync } from "node:fs";

const TERMS = readFileSync(new URL("../../scripts/php/php-terms.js", import.meta.url), "utf8");
const HOOKS = readFileSync(new URL("../../scripts/php/hooks.js", import.meta.url), "utf8");

const eq=(a,b,label)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error(label+" expected "+JSON.stringify(b)+" got "+JSON.stringify(a));};
globalThis.foundry={utils:{randomID:()=>"id"},dice:{Roll:{safeEval:s=>Function("return ("+s+")")()}}};
globalThis.game={i18n:{localize:s=>s},user:{isGM:true},messages:new Map()};
globalThis.canvas={ready:true,tokens:{controlled:[]}};
const termsModule=new Function(TERMS.replace(/^export\s+/gm,"")+"\nreturn {FLAG_SCOPE,FLAG_KEY,parseTerms,resolveTerms,resolveTermAmounts,termsLabel,getHpTypeName,hasPhp,simplifyPctExpr,startsWithPhpTerm};")();
const hooks=HOOKS.replace(/^import[^;]*;\s*/gm,"").replace(/^export\s+/gm,"");
const api=new Function("SUITE_MODULE_ID",...Object.keys(termsModule),hooks+"\nreturn {legacyCriticalMultipliers,preparePreviewCard,previewCard,trackPreview,refreshVisiblePreviews};")("pf1-damage-suite",...Object.values(termsModule));
let writes=0;
function button(initial){let text=initial;return {get textContent(){return text},set textContent(v){writes++;text=v},setAttribute(n,v){this[n]=v},removeAttribute(n){delete this[n]}}}
function label(type,side,mult){const pct="10",full="10% PF1PHP.HpType."+type;let b=button(full);let ds={phpLabelPct:pct,phpLabelHpType:type,phpSide:side};if(mult!=null)ds.phpPreviewMult=String(mult);return {dataset:ds,button:b,classList:{toggle(n,on){this[n]=on}},querySelector:s=>s===".pf1-php-button"?b:null}}
function header(initial){let h={dataset:{},title:"",getAttribute:()=>null,removeAttribute(n){delete this[n]}};let txt=String(initial);Object.defineProperty(h,"textContent",{get(){return txt},set(v){writes++;txt=v}});return h}
function makeCard(mult=2,legacy=true,grouped=false){
 const hpTerms=[{pctExpr:"10",hpType:"max"},{pctExpr:"10",hpType:"value"}]; const repeats=mult-1;
 const actor={system:{attributes:{hp:{max:100,value:50}}},isOwner:true};
 const attack={normalParts:[{partIdx:1,critRollIdx:1,terms:hpTerms,damageType:["slashing"]}],critParts:[],nonCritParts:[],normalRollTypes:[["slashing"],["slashing"]],critRollTypes:[["slashing"],["slashing"]]};
 const roll=()=>({total:2,options:{damageType:["slashing"],phpPhantomValue:2}});
 const rolls={damage:[{total:0,options:{damageType:["slashing"]}},roll()],critDamage:Array.from({length:2*repeats},(_,i)=>i%2?roll():{total:0,options:{damageType:["slashing"]}})};
 const message={flags:{"pf1-php":{phpData:{critMult:mult,attacks:[attack]}}},system:{rolls:{attacks:[rolls]}}};
 let ls=[label("max","normal",1),label("value","normal",1)];for(let r=0;r<repeats;r++){ls.push(label("max","crit",legacy?null:r===0?2:1),label("value","crit",legacy?null:r===0?2:1));}
 if(grouped){let l=label("max","crit",null);delete l.dataset.phpLabelPct;delete l.dataset.phpLabelHpType;l.dataset.phpTerms=JSON.stringify(hpTerms);ls=ls.slice(0,2).concat([l]);}
 const a=header(2),c=header(2*mult);const row={dataset:{index:"0"},querySelector:s=>s.includes('data-damage-type="normal"')?a:c,querySelectorAll:s=>s===".pf1-php-label"?ls:[]};
 const root={isConnected:true,querySelectorAll:s=>s===".chat-attack"?[row]:[]};
 return {actor,attack,rolls,message,ls,a,c,root}
}
{
 const c=makeCard(2,true);let p=api.preparePreviewCard(c.message,c.root);api.previewCard(p,c.actor,{hp:c.actor.system.attributes.hp});
 eq([c.a.textContent,c.c.textContent],["15","30"],"legacy totals");
 eq(c.ls.map(x=>x.button.textContent),["10","5","10","5"],"legacy buttons show only additional critical rolls");
 eq(c.ls.map(x=>x.classList["pf1-php-resolved"]),[true,true,true,true],"numeric style");
 const previous=writes;api.previewCard(p,c.actor,{hp:c.actor.system.attributes.hp});eq(writes,previous,"unchanged values avoid DOM writes");
 api.previewCard(p,null,null);eq([c.a.textContent,c.c.textContent],["2","4"],"restored totals");
}
{
 const c=makeCard(3,true);let p=api.preparePreviewCard(c.message,c.root);api.previewCard(p,c.actor,{hp:c.actor.system.attributes.hp});
 eq([c.a.textContent,c.c.textContent],["15","45"],"x3 totals");
 eq(c.ls.map(x=>x.button.textContent),["10","5","10","5","10","5"],"x3 additional critical rolls");
}
{
 const c=makeCard(2,true);
 c.attack.critParts.push({critRollIdx:0,terms:[{pctExpr:"10",hpType:"max"}],damageType:["slashing"]});
 c.ls.splice(2,0,label("max","crit",null));
 let p=api.preparePreviewCard(c.message,c.root);api.previewCard(p,c.actor,{hp:c.actor.system.attributes.hp});
 eq(c.ls.slice(2).map(x=>x.button.textContent),["10","10","5"],"critical-only and normal parts show each additional roll");
 eq(c.c.textContent,"40","critical-only damage is included");
}
{
 const c=makeCard(2,true,true);let p=api.preparePreviewCard(c.message,c.root);api.previewCard(p,c.actor,{hp:c.actor.system.attributes.hp});
 eq(c.ls[2].button.textContent,"15","legacy grouped terms show the extra roll");
}
{
 const c=makeCard(2,true);c.ls[3].dataset.phpLabelPct="11";let p=api.preparePreviewCard(c.message,c.root);api.previewCard(p,c.actor,{hp:c.actor.system.attributes.hp});
 eq(c.ls[2].button.textContent,"10% PF1PHP.HpType.max","ambiguous labels left as percentages");
}
{
 let callback;globalThis.IntersectionObserver=class{constructor(cb){callback=cb}observe(){}unobserve(){}};let scheduled=[];globalThis.requestAnimationFrame=fn=>scheduled.push(fn);
 const c=makeCard();let p=api.trackPreview(c.message,c.root);globalThis.canvas.tokens.controlled=[{actor:c.actor}];
 api.refreshVisiblePreviews();eq(c.a.textContent,"2","offscreen unchanged");
 callback([{target:c.root,isIntersecting:true}]);eq(scheduled.length,1,"one scheduled refresh");scheduled.shift()();eq(c.a.textContent,"15","visible updated");
 c.root.isConnected=false;api.refreshVisiblePreviews();eq(scheduled.length,0,"detached pruned");
 const many=Array.from({length:100},()=>makeCard());for(const x of many)api.trackPreview(x.message,x.root);
 writes=0;callback(many.slice(0,5).map(x=>({target:x.root,isIntersecting:true})));eq(scheduled.length,1,"100 cards coalesce to one update");scheduled.shift()();
 eq(many.filter(x=>x.a.textContent==="15").length,5,"only visible cards updated");
 eq(many.filter(x=>x.a.textContent==="2").length,95,"offscreen cards left untouched");
 eq(writes,30,"only visible card totals and buttons rewritten");
 callback([{target:many[99].root,isIntersecting:true}]);scheduled.shift()();eq(many[99].a.textContent,"15","card updates as it enters view");
}
{
 const c=makeCard(2,true); c.actor.system.attributes.hp.max=107; c.actor.system.attributes.hp.value=53;
 let prepared=api.preparePreviewCard(c.message,c.root); api.previewCard(prepared,c.actor,{hp:c.actor.system.attributes.hp});
 eq([c.a.textContent,c.c.textContent],["15","31"],"each term rounds separately after critical multiplier");
 eq(c.ls.map(x=>x.button.textContent),["10","5","10","5"],"percentage buttons round each displayed roll individually");
 c.actor.system.attributes.hp.max=5;c.actor.system.attributes.hp.value=5;
 api.previewCard(prepared,c.actor,{hp:c.actor.system.attributes.hp});
 eq([c.a.textContent,c.c.textContent],["2","2"],"minimum one per positive term");
 eq(c.ls.map(x=>x.button.textContent),["1","1","1","1"],"minimum per displayed term");
}
{
 const c=makeCard(3,true); c.actor.system.attributes.hp.max=107; c.actor.system.attributes.hp.value=53;
 const prepared=api.preparePreviewCard(c.message,c.root);api.previewCard(prepared,c.actor,{hp:c.actor.system.attributes.hp});
 eq(c.c.textContent,"47","x3 damage rounds each term after the full multiplier");
 eq(c.ls.slice(2).map(x=>x.button.textContent),["10","5","10","5"],"individual critical rows show only additional shares");
}
{
 const c=makeCard(2,false); // Cards from the previous version stored a doubled critical preview.
 let p=api.preparePreviewCard(c.message,c.root);api.previewCard(p,c.actor,{hp:c.actor.system.attributes.hp});
 eq([c.a.textContent,c.c.textContent],["15","30"],"critical header still includes normal plus the additional roll");
 eq(c.ls.map(x=>x.button.textContent),["10","5","10","5"],"saved doubled critical metadata is corrected");
}
{
 const c=makeCard(3,false);
 let p=api.preparePreviewCard(c.message,c.root);api.previewCard(p,c.actor,{hp:c.actor.system.attributes.hp});
 eq(c.c.textContent,"45","x3 critical total remains unchanged");
 eq(c.ls.slice(2).map(x=>x.button.textContent),["10","5","10","5"],"x3 critical rows match additional rolls");
}
{
 const c=makeCard(3,false);
 c.attack.normalParts[0].terms=[{pctExpr:"10",hpType:"max"}];
 c.rolls.damage=[{total:10,options:{damageType:["slashing"]}},{total:1,options:{damageType:["slashing"],phpPhantomValue:1}}];
 c.rolls.critDamage=Array.from({length:4},(_,i)=>i%2?{total:1,options:{damageType:["slashing"],phpPhantomValue:1}}:{total:10,options:{damageType:["slashing"]}});
 c.ls.splice(0,c.ls.length,label("max","normal",1),label("max","crit",2),label("max","crit",1));
 const before=JSON.stringify(c.message);const p=api.preparePreviewCard(c.message,c.root);
 api.previewCard(p,c.actor,{hp:c.actor.system.attributes.hp});
 eq([c.a.textContent,c.c.textContent],["20","60"],"mixed damage totals match application");
 eq(c.ls.map(x=>x.button.textContent),["10","10","10"],"mixed critical rows show only extra rolls");
 eq(JSON.stringify(c.message),before,"preview never mutates saved or applied damage");
}
{
 const c=makeCard(2,false);c.message.flags["pf1-php"].phpData.critMult=1;
 const p=api.preparePreviewCard(c.message,c.root);api.previewCard(p,c.actor,{hp:c.actor.system.attributes.hp});
 eq([c.a.textContent,c.c.textContent],["15","15"],"x1 critical total remains unchanged");
 eq(c.ls.slice(2).map(x=>x.button.textContent),["10","5"],"x1 critical buttons are not doubled");
}
console.log("PASS legacy critical rows, combined labels, x3, ambiguous fallback, no redundant writes, visible and detached cards");

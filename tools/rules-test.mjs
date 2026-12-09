// Checks the rules published in the database console against what the game sends. Run after pasting new rules:
//   node tools/rules-test.mjs
// It signs in three throwaway anonymous users, plays in the room ZZTEST and deletes everything again.
import { readFileSync } from "node:fs";
// every case the site lists must be accepted; the newest is the one used throughout
const CASES=JSON.parse(readFileSync(new URL("../cases/manifest.js",import.meta.url),"utf8").match(/\[.*\]/)[0]);
const KEY="AIzaSyBp-9lEhGMnPDZPlbvYrBr_sAvdSCajm48", DB="https://detective-duo-web-default-rtdb.asia-southeast1.firebasedatabase.app";
const id=(a,b)=>fetch(`https://identitytoolkit.googleapis.com/v1/accounts:${a}?key=${KEY}`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(b)}).then(r=>r.json());
const A=await id("signUp",{returnSecureToken:true}), B=await id("signUp",{returnSecureToken:true}), C=await id("signUp",{returnSecureToken:true});
if(!A.idToken){console.log("anonymous sign-in failed:",A.error?.message);process.exit()}
const R="ZZTEST", CASE=CASES.at(-1), NOW={".sv":"timestamp"};
async function t(label,want,method,path,who,body){const r=await fetch(`${DB}/${path}.json${who?`?auth=${who.idToken}`:""}`,{method,body:body===undefined?undefined:JSON.stringify(body)});console.log((r.ok===want?"ok  ":"FAIL")+" "+label+" -> "+r.status)}
await t("signed-out read blocked",false,"GET",`rooms/${R}`,null);
await t("listing rooms blocked",false,"GET","rooms",A);
await t("create room",true,"PUT",`rooms/${R}/c`,A,"*");
await t("A cannot join without a seat",false,"PUT",`rooms/${R}/players/${A.localId}`,A,{role:"A",c:""});
await t("A takes seat 1",true,"PUT",`rooms/${R}/seats/1`,A,A.localId);
await t("B cannot steal seat 1",false,"PUT",`rooms/${R}/seats/1`,B,B.localId);
await t("B takes seat 2",true,"PUT",`rooms/${R}/seats/2`,B,B.localId);
await t("no third seat",false,"PUT",`rooms/${R}/seats/3`,C,C.localId);
await t("C cannot take a seat",false,"PUT",`rooms/${R}/seats/2`,C,C.localId);
await t("C cannot join",false,"PUT",`rooms/${R}/players/${C.localId}`,C,{role:"A",c:""});
await t("C cannot write progress",false,"PUT",`rooms/${R}/p/${CASE}/${C.localId}`,C,{code:"DD1.x",who:"A"});
await t("A joins",true,"PUT",`rooms/${R}/players/${A.localId}`,A,{role:"A",c:""});
await t("B joins",true,"PUT",`rooms/${R}/players/${B.localId}`,B,{role:"B",c:""});
await t("B reads room",true,"GET",`rooms/${R}`,B);
await t("B updates self",true,"PATCH",`rooms/${R}/players/${B.localId}`,B,{show:{n:1}});
await t("B cannot overwrite A",false,"PUT",`rooms/${R}/players/${A.localId}`,B,{role:"B"});
await t("A saves progress",true,"PUT",`rooms/${R}/p/${CASE}/${A.localId}`,A,{code:"DD1.x",who:"A"});
const me=`rooms/${R}/players/${A.localId}`, mine=`rooms/${R}/p/${CASE}/${A.localId}`, m={c:CASE,d:"0-1",t:"A file with a fairly long title",n:Date.now()};
for(const [name,body] of Object.entries({
  "joins with everything": {role:"A",c:CASE,s:"talk:2",at:NOW,show:m,ask:m,point:{...m,b:3},got:m.n},
  "asks a question": {say:{c:CASE,si:1,q:"where",n:m.n}},
  "cracks a lie": {say:{c:CASE,si:1,x:"where",d:"0-1",n:m.n}},
  "shows the wrong file": {say:{c:CASE,si:1,d:"0-1",k:-1,n:m.n}},
  "drags a pin": {drag:{c:CASE,r:"d:A file with a fairly long title",x:0.5,v:2.25,n:m.n}},
  "signs the warrant": {sign:{c:CASE,k:0,d:"",n:m.n}},
  "withdraws it": {sign:null},
  "goes to the archive": {c:"",s:"briefing"},
})) await t("A "+name,true,"PATCH",me,A,body);
await t("progress with a time",true,"PUT",mine,A,{code:"DD1."+"x".repeat(40000),who:"A",at:NOW});
for(const c of CASES) await t("progress accepted for "+c,true,"PUT",`rooms/${R}/p/${c}/${A.localId}`,A,{code:"DD1.x",who:"A"});
await t("progress too big",false,"PUT",mine,A,{code:"x".repeat(60000),who:"A"});
await t("unknown case",false,"PUT",`rooms/${R}/p/case-999/${A.localId}`,A,{code:"DD1.x",who:"A"});
await t("extra field on progress",false,"PATCH",mine,A,{junk:"x"});
await t("extra field on player",false,"PATCH",me,A,{junk:"x"});
await t("player too long",false,"PATCH",me,A,{s:"x".repeat(100)});
await t("junk beside the room",false,"PUT",`rooms/${R}/junk`,A,"x");
await t("short room code",false,"PUT","rooms/ZZZ/c",A,"*");
await t("cannot delete occupied room",false,"DELETE",`rooms/${R}`,B);
await t("B leaves",true,"DELETE",`rooms/${R}/players/${B.localId}`,B);
await t("A leaves",true,"DELETE",`rooms/${R}/players/${A.localId}`,A);
await t("A frees seat",true,"DELETE",`rooms/${R}/seats/1`,A);
await t("delete empty room",true,"DELETE",`rooms/${R}`,A);
for(const u of [A,B,C]) await id("delete",{idToken:u.idToken});

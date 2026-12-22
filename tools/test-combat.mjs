import { Match, MAP } from '../server/match.js';
import { ST, FL } from '../shared/config.js';
const hub={matches:new Set(),join(){}}; const client=n=>({name:n,ws:{readyState:1,send(){}},out:[],actor:null,match:null});
let fails=0; const check=(n,ok,x='')=>{console.log(`${ok?'PASS':'FAIL'} ${n} ${x}`); if(!ok)fails++;};
const m=new Match(hub,'combat','quads','regular','br'); const c=client('Tester'); m.addClient(c); m.start();
check('roster100',m.actors.length===100);
const a=c.actor; a.state=ST.GROUND; a.x=0;a.z=0;a.y=Math.max(0,MAP.height(0,0))+0.1; a.yaw=0;
const foe=m.actors.find(x=>x.squad!==a.squad); foe.state=ST.GROUND; foe.x=0;foe.z=-8;foe.y=a.y; foe.health=150;foe.armor=0;
const knives=a.knives; m.onKnife(a,{d:[0,0,-1]}); check('throwing knife hits',a.knives===knives-1 && foe.state!==ST.GROUND,`state=${foe.state}`);
// finisher on downed foe (reset if killed)
foe.state=ST.DOWNED; foe.downHp=50; foe.x=0;foe.z=-1.5;foe.y=a.y; m.finisher(a,{id:foe.id}); check('finisher',foe.state===ST.DEAD||foe.state===ST.GULAG_WAIT);
// stun + smoke projectiles
const foe2=m.actors.find(x=>x.squad!==a.squad&&x!==foe); foe2.state=ST.GROUND; foe2.x=0;foe2.z=-12;foe2.y=a.y;
a.stuns=1;m.onEquip(a,{kind:'stun',d:[0,0.2,-1]}); check('stun thrown',a.stuns===0&&m.projectiles.some(p=>p.kind==='stun'));
for(let i=0;i<90;i++){m.time+=1/30;m.updateProjectiles(1/30);}
check('stun applies',foe2.stunnedUntil>m.time,`stunnedUntil=${foe2.stunnedUntil} time=${m.time}`);
a.smokes=1;m.onEquip(a,{kind:'smoke',d:[0,0.2,-1]}); for(let i=0;i<90;i++){m.time+=1/30;m.updateProjectiles(1/30);}
check('smoke zone', (m.smokes??[]).length>0);
// sensor + ghost
a.sensor=true; foe2.x=5;foe2.z=0;foe2.y=a.y;foe2.perk='shadowstep';foe2.flags=FL.CROUCH; c.out.length=0; m.onSensor(a);
check('sensor event',c.out.some(e=>e.e==='sensor'));
// streak wheel + shop items
a.cash=20000; a.x=MAP.buyStations[0][0];a.z=MAP.buyStations[0][2];a.y=MAP.buyStations[0][1];
m.onBuy(a,{item:'satchel'}); m.onBuy(a,{item:'token'}); m.onBuy(a,{item:'equipment'}); m.onBuy(a,{item:'uav'}); m.onBuy(a,{item:'cluster'});
check('buy satchel/token/equipment/streaks',a.satchel&&a.token&&a.streaks.length===2,`streaks=${a.streaks}`);
m.onMessage(c,{t:'streakCycle'}); check('streak cycle',a.streak==='cluster');
// loadout perk
const d={id:999,x:a.x,y:a.y,z:a.z,landAt:0,used:new Set()}; m.drops.push(d); m.onLoadout(a,{drop:999,idx:0});
check('loadout perk+satchel',a.perk==='longstride'&&a.satchel&&a.knives===2);
// squad order leader
const mate=a.squad.members.find(x=>x!==a); mate.client=client('Mate'); mate.client.out=[]; m.onOrder(a,{order:'push',p:[1,a.y,2]});
check('leader order to squad',mate.client.out.some(e=>e.e==='ping'&&e.kind==='order'));
// token redeploy
a.state=ST.DEAD;a.diedAt=m.time-6;a.token=true; m.tick(1/30); check('redeploy token',a.state===ST.FREEFALL&&!a.token);
// squad snapshot fields via sendSnapshots capture
let sent=''; c.ws.send=s=>sent=s; m.sendSnapshots(); const snap=JSON.parse(sent);
check('snapshot squad kills/leader/plates',snap.squad[0].length===13 && 'streaks' in snap.me && 'perk' in snap.me);
console.log(fails?`${fails} FAILURES`:'ALL PASS'); process.exit(fails?1:0);

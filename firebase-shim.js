/* Firebase を使って、ページ側が期待する claude.use('db'|'user'|'room') と同じ形の API を提供する */
(function(){
  var cfg=window.FIREBASE_CONFIG;
  if(!cfg||!cfg.apiKey||!window.firebase){return}
  firebase.initializeApp(cfg);
  var auth=firebase.auth(),fs=firebase.firestore(),rtdb=null;
  if(cfg.databaseURL){try{rtdb=firebase.database()}catch(e){console.error('Realtime Database に接続できません',e)}}
  /* 対戦サーバー（Realtime Database）の接続監視。切れたままなら張り直し、だめならロングポーリングに切り替える */
  var conn=false,connSubs=[],down=0,tries=0;
  function kick(){try{rtdb.goOffline();rtdb.goOnline()}catch(e){}}
  if(rtdb){try{rtdb.ref('.info/connected').on('value',function(s){conn=!!s.val();if(conn){down=0;tries=0}connSubs.slice().forEach(function(f){try{f(conn)}catch(e){}})})}catch(e){}
    setInterval(function(){if(conn)return;down+=5;if(down>=10&&down%10===0){tries++;if(tries===2){try{firebase.database.INTERNAL.forceLongPolling()}catch(e){}}kick()}},5000);
    if(typeof document!=='undefined')document.addEventListener('visibilitychange',function(){if(document.visibilityState==='visible'&&!conn)kick()})}
  var ready=new Promise(function(res){
    var done=false;auth.onAuthStateChanged(function(u){if(u&&!done){done=true;res(u)}});
    auth.signInAnonymously().catch(function(e){console.error('匿名ログインに失敗',e);if(!done){done=true;res(null)}});
  });
  function snapDoc(s){return {id:s.id,exists:s.exists,data:function(){return s.data()}}}
  /* 1件の読み書きは REST で行う（アプリ内ブラウザなどで SDK の常時接続が切れても書き込みが止まらないように） */
  var REST='https://firestore.googleapis.com/v1/projects/'+cfg.projectId+'/databases/(default)/documents/';
  function enc(v){if(v===null||v===undefined)return {nullValue:null};if(typeof v==='boolean')return {booleanValue:v};
    if(typeof v==='number')return Number.isInteger(v)?{integerValue:String(v)}:{doubleValue:v};if(typeof v==='string')return {stringValue:v};
    if(Array.isArray(v))return {arrayValue:{values:v.map(enc)}};var f={};for(var k in v)if(v[k]!==undefined)f[k]=enc(v[k]);return {mapValue:{fields:f}}}
  function dec(x){if(!x)return null;if('stringValue' in x)return x.stringValue;if('integerValue' in x)return Number(x.integerValue);if('doubleValue' in x)return x.doubleValue;
    if('booleanValue' in x)return x.booleanValue;if('arrayValue' in x)return (x.arrayValue.values||[]).map(dec);
    if('mapValue' in x){var o={},f=x.mapValue.fields||{};for(var k in f)o[k]=dec(f[k]);return o}if('timestampValue' in x)return x.timestampValue;return null}
  function rest(method,path,body){return ready.then(function(u){if(!u)throw Error('noauth');return u.getIdToken()}).then(function(t){
    return fetch(REST+path,{method:method,cache:'no-store',headers:{'Authorization':'Bearer '+t,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined})}).then(function(r){
    if(r.status===404&&method==='GET')return null;if(!r.ok)return r.text().then(function(t){var e=Error('REST '+r.status+' '+t.slice(0,200));e.http=r.status;throw e});return r.json()})}
  function viaRest(p,fallback){return p.catch(function(e){if(e&&e.http)throw e;console.warn('REST失敗、SDKで再試行',e);return fallback()})}
  function docRef(path){var r=fs.doc(path),id=path.split('/').pop();return {
    get:function(){return viaRest(rest('GET',path).then(function(j){var d=j?dec({mapValue:{fields:j.fields||{}}}):undefined;return {id:id,exists:!!j,data:function(){return d}}}),
      function(){return ready.then(function(){return r.get()}).then(snapDoc)})},
    set:function(d){return viaRest(rest('PATCH',path,{fields:enc(d).mapValue.fields}).then(function(){}),function(){return ready.then(function(){return r.set(d)})})},
    update:function(d){return ready.then(function(){return r.update(d)})},
    delete:function(){return viaRest(rest('DELETE',path).then(function(){}),function(){return ready.then(function(){return r.delete()})})},
    onSnapshot:function(n,e){return r.onSnapshot(function(s){n(snapDoc(s))},e)}}}
  function query(ref){return {
    limit:function(n){return query(ref.limit(n))},
    orderBy:function(f,d){return query(ref.orderBy(f,d))},
    where:function(a,b,c){return query(ref.where(a,b,c))},
    get:function(){return ref.get().then(function(s){return {docs:s.docs.map(snapDoc)}})},
    onSnapshot:function(n,e){return ref.onSnapshot(function(s){n({docs:s.docs.map(snapDoc),fromCache:s.metadata.fromCache})},e)}}}
  function listAll(p){var out=[];function page(tok){return rest('GET',p+'?pageSize=300'+(tok?'&pageToken='+encodeURIComponent(tok):'')).then(function(j){
    (j&&j.documents||[]).forEach(function(d){var id=d.name.split('/').pop(),v=dec({mapValue:{fields:d.fields||{}}});out.push({id:id,exists:true,data:function(){return v}})});
    if(j&&j.nextPageToken&&out.length<3000)return page(j.nextPageToken);return out})}return page('')}
  var db={doc:docRef,collection:function(p){var q=query(fs.collection(p));q.doc=function(id){return docRef(p+'/'+id)};q.path=p;q.list=function(){return listAll(p)};return q}};
  var user={id:function(){return ready.then(function(u){return u?u.uid:null})},can:function(){return ready.then(function(u){return !!u})},
    isOwner:function(){return Promise.resolve(false)},canEdit:function(){return Promise.resolve(false)},name:function(){return Promise.resolve('')}};
  function mkRoom(name){
    var me=Math.random().toString(36).slice(2,12),mine={},subs=[],peers=[],uid=null,myRef=null;
    var base=rtdb.ref('rooms/'+name+'/peers');
    var started=ready.then(function(u){uid=u?u.uid:null;myRef=base.child(me);myRef.onDisconnect().remove()});
    var readErr=null;
    /* 再接続したら、切断時に消えた自分の在席情報を書き直す（onDisconnect は1回きりなので張り直す） */
    connSubs.push(function(c){if(!c||!myRef||!uid)return;try{myRef.onDisconnect().remove()}catch(e){}if(wrote)myRef.set({p:JSON.parse(JSON.stringify(mine)),by:uid,t:firebase.database.ServerValue.TIMESTAMP}).catch(function(){});
      if(readErr){readErr=null;listen()}});
    /* 生存確認：表示中（またはマッチング待ち・募集中）のあいだ1分ごとに時刻を更新し、4分更新のない接続は数えない */
    var off=0;try{rtdb.ref('.info/serverTimeOffset').on('value',function(s){off=s.val()||0})}catch(e){}
    var FRESH=240000,wrote=false;
    function beat(){if(!myRef||!uid||!wrote)return;var vis=typeof document==='undefined'||document.visibilityState!=='hidden';if(vis||mine.mm||mine.host)myRef.set({p:JSON.parse(JSON.stringify(mine)),by:uid,t:firebase.database.ServerValue.TIMESTAMP}).catch(function(){})}
    setInterval(beat,60000);if(typeof document!=='undefined')document.addEventListener('visibilitychange',function(){if(document.visibilityState==='visible')beat()});
    setInterval(function(){subs.slice().forEach(function(f){try{f({peers:live(),joined:[],left:[],updated:[]})}catch(e){}})},30000);
    function live(){var now=Date.now()+off;return peers.filter(function(p){return p.isMe||!p.updatedAt||now-p.updatedAt<FRESH})}
    function listen(){base.on('value',function(s){readErr=null;var v=s.val()||{};
      peers=Object.keys(v).map(function(k){var x=v[k]||{};return {peer:k,by:x.by||null,isMe:k===me,sameTab:k===me,kind:'viewer',guest:false,presence:x.p||{},updatedAt:x.t||0}});
      subs.slice().forEach(function(f){try{f({peers:live(),joined:[],left:[],updated:[]})}catch(e){console.error(e)}})},function(e){readErr=e;console.error('対戦ルームの読み込みに失敗',e)})}
    started.then(listen);
    return {name:name,
      presence:function(patch){Object.keys(patch).forEach(function(k){if(patch[k]===null)delete mine[k];else mine[k]=patch[k]});
        var body=JSON.parse(JSON.stringify(mine));
        wrote=true;return started.then(function(){if(myRef&&uid)return myRef.set({p:body,by:uid,t:firebase.database.ServerValue.TIMESTAMP})})},
      peers:function(){return live()},
      onPeers:function(f){subs.push(f);return function(){var i=subs.indexOf(f);if(i>=0)subs.splice(i,1)}},
      on:function(){return function(){}},emit:function(){return Promise.resolve()},
      connected:function(){return conn&&!!uid&&!readErr},status:function(){return !uid?'noauth':readErr?'denied':conn?'ok':'offline'},
      onConnection:function(f){var g=function(){f(conn)};connSubs.push(g);g();return function(){var i=connSubs.indexOf(g);if(i>=0)connSubs.splice(i,1)}},
      leave:function(){base.off();return started.then(function(){if(myRef)return myRef.remove()})},
      join:function(n){return Promise.resolve(mkRoom(n))}};
  }
  var lobby=null;
  window.claude={use:function(n){
    if(n==='db')return Promise.resolve(db);
    if(n==='user')return Promise.resolve(user);
    if(n==='room'){if(!rtdb)return Promise.resolve(null);if(!lobby)lobby=mkRoom('lobby');return Promise.resolve(lobby)}
    return Promise.resolve(null)}};
})();

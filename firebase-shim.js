/* Firebase を使って、ページ側が期待する claude.use('db'|'user'|'room') と同じ形の API を提供する */
(function(){
  var cfg=window.FIREBASE_CONFIG;
  if(!cfg||!cfg.apiKey||!window.firebase){return}
  firebase.initializeApp(cfg);
  var auth=firebase.auth(),fs=firebase.firestore(),rtdb=null;
  if(cfg.databaseURL){try{rtdb=firebase.database()}catch(e){console.error('Realtime Database に接続できません',e)}}
  var ready=new Promise(function(res){
    var done=false;auth.onAuthStateChanged(function(u){if(u&&!done){done=true;res(u)}});
    auth.signInAnonymously().catch(function(e){console.error('匿名ログインに失敗',e);if(!done){done=true;res(null)}});
  });
  function snapDoc(s){return {id:s.id,exists:s.exists,data:function(){return s.data()}}}
  function docRef(path){var r=fs.doc(path);return {
    get:function(){return ready.then(function(){return r.get()}).then(snapDoc)},
    set:function(d){return ready.then(function(){return r.set(d)})},
    update:function(d){return ready.then(function(){return r.update(d)})},
    delete:function(){return ready.then(function(){return r.delete()})},
    onSnapshot:function(n,e){return r.onSnapshot(function(s){n(snapDoc(s))},e)}}}
  function query(ref){return {
    limit:function(n){return query(ref.limit(n))},
    orderBy:function(f,d){return query(ref.orderBy(f,d))},
    where:function(a,b,c){return query(ref.where(a,b,c))},
    get:function(){return ref.get().then(function(s){return {docs:s.docs.map(snapDoc)}})},
    onSnapshot:function(n,e){return ref.onSnapshot(function(s){n({docs:s.docs.map(snapDoc),fromCache:s.metadata.fromCache})},e)}}}
  var db={doc:docRef,collection:function(p){var q=query(fs.collection(p));q.doc=function(id){return docRef(p+'/'+id)};q.path=p;return q}};
  var user={id:function(){return ready.then(function(u){return u?u.uid:null})},can:function(){return ready.then(function(u){return !!u})},
    isOwner:function(){return Promise.resolve(false)},canEdit:function(){return Promise.resolve(false)},name:function(){return Promise.resolve('')}};
  function mkRoom(name){
    var me=Math.random().toString(36).slice(2,12),mine={},subs=[],peers=[],uid=null,myRef=null;
    var base=rtdb.ref('rooms/'+name+'/peers');
    var started=ready.then(function(u){uid=u?u.uid:null;myRef=base.child(me);myRef.onDisconnect().remove()});
    started.then(function(){base.on('value',function(s){var v=s.val()||{};
      peers=Object.keys(v).map(function(k){var x=v[k]||{};return {peer:k,by:x.by||null,isMe:k===me,sameTab:k===me,kind:'viewer',guest:false,presence:x.p||{},updatedAt:x.t||0}});
      subs.slice().forEach(function(f){try{f({peers:peers,joined:[],left:[],updated:[]})}catch(e){console.error(e)}})},function(e){console.error('対戦ルームの読み込みに失敗',e)})});
    return {name:name,
      presence:function(patch){Object.keys(patch).forEach(function(k){if(patch[k]===null)delete mine[k];else mine[k]=patch[k]});
        var body=JSON.parse(JSON.stringify(mine));
        return started.then(function(){if(myRef&&uid)return myRef.set({p:body,by:uid,t:firebase.database.ServerValue.TIMESTAMP})})},
      peers:function(){return peers},
      onPeers:function(f){subs.push(f);return function(){var i=subs.indexOf(f);if(i>=0)subs.splice(i,1)}},
      on:function(){return function(){}},emit:function(){return Promise.resolve()},
      connected:function(){return true},onConnection:function(f){f(true);return function(){}},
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

const fs=require("fs"),vm=require("vm")
const el=()=>({value:"",children:[],append(){},style:{},dataset:{},classList:{toggle(){}},setAttribute(){},removeAttribute(){}})
const els={}, store={prefs:JSON.stringify({genres:["Pop","Rock"],decades:["8"],mode:"easy"})}
const ctx={console,URLSearchParams,document:{getElementById:i=>els[i]??=el(),createElement:el},navigator:{},window:{},
 localStorage:{getItem:k=>store[k]??null,setItem:(k,v)=>store[k]=v},
}
ctx.document.head={append(t){const q=new URL(t.src).searchParams,n=q.get('term');setTimeout(()=>ctx.window[q.get('callback')]({results:Array.from({length:10},(_,i)=>({trackId:n+i,trackName:'T'+i,artistName:n,releaseDate:'1985',previewUrl:'p'}))}))}};ctx.setTimeout=setTimeout;ctx.clearTimeout=clearTimeout;ctx.URL=URL
ctx.document.createElement=()=>Object.assign(el(),{remove(){}})
vm.createContext(ctx)
vm.runInContext(["artists","logic","game"].map(f=>fs.readFileSync(`${f}.js`,"utf8")).join("\n"),ctx)
vm.runInContext(`(async()=>{
 const total=candidates().length*10, seen=new Set()
 for(let i=0;i<total;i++){const s=await pickSong(), k=songKey(s); if(seen.has(k)) throw Error("repeat at "+i+" of "+total); seen.add(k); played.push(k)}
 const first=played[0], r=songKey(await pickSong()); if(played.indexOf(r)>total/4+1) throw Error("repeat not old")
 console.log("acts",candidates().length,"no repeats across",total,"songs; then oldest first. Europe strict:",tidy([{artist:"D-Block Europe",title:"x"},{artist:"Europe",title:"y"}],"Europe",true).length)
})().catch(e=>{console.log("FAIL",e.message)})`,ctx)

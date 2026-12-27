const {db,json,cors}=require("./_lib/firebase");
module.exports=async function(req,res){
  cors(req,res);
  if(req.method==="OPTIONS") return res.status(204).end();
  if(req.method!=="GET") return json(res,405,{error:"Method not allowed"});
  try{
    if(String(req.query?.mode||"")==="profile"){
      const requested=String(req.query?.username||"").replace(/^@/,"").trim();
      if(!/^[A-Za-z0-9._-]{3,40}$/.test(requested)) return json(res,400,{error:"Invalid username"});
      const users=await db("/users");
      const match=Object.entries(users||{}).find(([uid,u])=>String(u?.username||"").toLowerCase()===requested.toLowerCase());
      if(!match) return json(res,404,{error:"Public profile not found"});
      const [uid,profile]=match;
      const safeUrl=value=>typeof value==="string"&&/^https:\\/\\//i.test(value)?value:"";
      const posts=await db("/posts");
      const videos=Object.entries(posts||{}).map(([id,p])=>({... (p||{}),id}))
        .filter(p=>p.ownerId===uid&&String(p.privacy||"").toLowerCase()==="public"&&typeof p.videoUrl==="string"&&/^https:\\/\\//i.test(p.videoUrl))
        .sort((a,b)=>(Number(b.createdAt)||0)-(Number(a.createdAt)||0)).slice(0,50)
        .map(p=>({id:p.id,caption:String(p.caption||"").slice(0,2000),videoUrl:p.videoUrl,coverUrl:safeUrl(p.coverUrl),createdAt:Number(p.createdAt)||0}));
      res.setHeader("Cache-Control","public, s-maxage=30, stale-while-revalidate=60");
      return json(res,200,{profile:{uid,username:String(profile.username||requested).slice(0,40),realName:String(profile.realName||"").slice(0,80),bio:String(profile.bio||"").slice(0,500),profileImage:safeUrl(profile.profileImage)},videos});
    }
    const posts=await db("/posts");
    const videos=Object.entries(posts||{}).map(([id,p])=>({... (p||{}),id}))
      .filter(p=>String(p.privacy||"").toLowerCase()==="public" && typeof p.videoUrl==="string" && /^https:\/\//i.test(p.videoUrl))
      .sort((a,b)=>(Number(b.createdAt)||0)-(Number(a.createdAt)||0)).slice(0,100)
      .map(p=>({id:p.id,creator:String(p.creator||"Creator").slice(0,80),avatarUrl:/^https:\/\//i.test(p.avatarUrl||"")?p.avatarUrl:"",caption:String(p.caption||"").slice(0,2000),videoUrl:p.videoUrl,coverUrl:/^https:\/\//i.test(p.coverUrl||"")?p.coverUrl:"",createdAt:Number(p.createdAt)||0,duration:Number(p.duration)||0,hashtags:Array.isArray(p.hashtags)?p.hashtags.slice(0,12).map(x=>String(x).slice(0,40)):[]}));
    res.setHeader("Cache-Control","public, s-maxage=30, stale-while-revalidate=60");
    return json(res,200,{videos});
  }catch(e){return json(res,503,{error:"Public video feed is temporarily unavailable"});}
};

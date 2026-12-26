const {db,json,cors}=require("./_lib/firebase");
module.exports=async function(req,res){
  cors(req,res);
  if(req.method==="OPTIONS") return res.status(204).end();
  if(req.method!=="GET") return json(res,405,{error:"Method not allowed"});
  try{
    const posts=await db("/posts");
    const videos=Object.entries(posts||{}).map(([id,p])=>({... (p||{}),id}))
      .filter(p=>String(p.privacy||"").toLowerCase()==="public" && typeof p.videoUrl==="string" && /^https:\/\//i.test(p.videoUrl))
      .sort((a,b)=>(Number(b.createdAt)||0)-(Number(a.createdAt)||0)).slice(0,100)
      .map(p=>({id:p.id,creator:String(p.creator||"Creator").slice(0,80),avatarUrl:/^https:\/\//i.test(p.avatarUrl||"")?p.avatarUrl:"",caption:String(p.caption||"").slice(0,2000),videoUrl:p.videoUrl,coverUrl:/^https:\/\//i.test(p.coverUrl||"")?p.coverUrl:"",createdAt:Number(p.createdAt)||0,duration:Number(p.duration)||0,hashtags:Array.isArray(p.hashtags)?p.hashtags.slice(0,12).map(x=>String(x).slice(0,40)):[]}));
    res.setHeader("Cache-Control","public, s-maxage=30, stale-while-revalidate=60");
    return json(res,200,{videos});
  }catch(e){return json(res,503,{error:"Public video feed is temporarily unavailable"});}
};

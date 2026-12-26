const {db,verifyUser,json,cors}=require("../_lib/firebase");
module.exports=async function(req,res){
  cors(req,res);
  if(req.method==="OPTIONS") return res.status(204).end();
  if(req.method!=="GET") return json(res,405,{error:"Method not allowed"});
  try{
    const user=await verifyUser(req);if(!user)return json(res,401,{error:"Please log in again."});
    const rows=await db("/supportTickets");
    const tickets=Object.entries(rows||{}).filter(([,t])=>t&&t.uid===user.uid).map(([id,t])=>({id,...t})).sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
    return json(res,200,{tickets});
  }catch(e){return json(res,503,{error:"Support history is temporarily unavailable."});}
};

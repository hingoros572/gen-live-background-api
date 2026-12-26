const {db,verifyUser,json,cors}=require("../_lib/firebase");
function isAdmin(uid){return (process.env.ADMIN_UIDS||"").split(",").map(x=>x.trim()).filter(Boolean).includes(uid);}
module.exports=async function(req,res){
  cors(req,res);
  if(req.method==="OPTIONS") return res.status(204).end();
  try{
    const user=await verifyUser(req);if(!user)return json(res,401,{error:"Authentication required"});
    if(!isAdmin(user.uid))return json(res,403,{error:"Admin access required"});
    if(req.method==="GET"){
      const rows=await db("/supportTickets");
      const tickets=Object.entries(rows||{}).map(([id,t])=>({id,...t})).sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
      return json(res,200,{tickets});
    }
    if(req.method==="POST"){
      const {ticketId,reply,status}=req.body||{};
      if(!ticketId||typeof reply!=="string"||reply.trim().length<2||reply.length>5000)return json(res,400,{error:"Ticket ID and reply are required"});
      const existing=await db("/supportTickets/"+encodeURIComponent(ticketId));
      if(!existing)return json(res,404,{error:"Ticket not found"});
      const replies=Array.isArray(existing.replies)?existing.replies:[];
      replies.push({message:reply.trim(),adminUid:user.uid,createdAt:Date.now()});
      await db("/supportTickets/"+encodeURIComponent(ticketId),{method:"PATCH",body:JSON.stringify({replies,status:status==="Closed"?"Closed":"Replied",updatedAt:Date.now()})});
      return json(res,200,{ok:true});
    }
    return json(res,405,{error:"Method not allowed"});
  }catch(e){return json(res,503,{error:"Admin support service is temporarily unavailable"});}
};

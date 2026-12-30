const {db,verifyUser,json,cors}=require("./_lib/firebase");
const handleCreatorDna=require("./_lib/creator-dna");

function routeMode(req){
  const url=new URL(req.url||"/api/support","https://internal.invalid");
  return String((req.query&&req.query.mode)||url.searchParams.get("mode")||"submit").toLowerCase();
}
function isAdmin(uid){
  return (process.env.ADMIN_UIDS||"").split(",").map(x=>x.trim()).filter(Boolean).includes(uid);
}

module.exports=async function(req,res){
  cors(req,res);
  if(req.method==="OPTIONS") return res.status(204).end();
  const mode=routeMode(req);

  try{
    const user=await verifyUser(req);
    if(!user) return json(res,401,{error:mode==="admin"?"Authentication required":"Please log in again."});
    if(mode==="creator-dna") return handleCreatorDna(req,res,user,req.body||{});

    if(mode==="admin"){
      if(!isAdmin(user.uid)) return json(res,403,{error:"Admin access required"});
      if(req.method==="GET"){
        const rows=await db("/supportTickets");
        const tickets=Object.entries(rows||{}).map(([id,t])=>({id,...t})).sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
        return json(res,200,{tickets});
      }
      if(req.method==="POST"){
        const {ticketId,reply,status}=req.body||{};
        if(!ticketId||typeof reply!=="string"||reply.trim().length<2||reply.length>5000) return json(res,400,{error:"Ticket ID and reply are required"});
        const key=encodeURIComponent(ticketId);
        const existing=await db("/supportTickets/"+key);
        if(!existing) return json(res,404,{error:"Ticket not found"});
        const replies=Array.isArray(existing.replies)?existing.replies:[];
        replies.push({message:reply.trim(),adminUid:user.uid,createdAt:Date.now()});
        await db("/supportTickets/"+key,{method:"PATCH",body:JSON.stringify({replies,status:status==="Closed"?"Closed":"Replied",updatedAt:Date.now()})});
        return json(res,200,{ok:true});
      }
      return json(res,405,{error:"Method not allowed"});
    }

    if(mode==="my"){
      if(req.method!=="GET") return json(res,405,{error:"Method not allowed"});
      const rows=await db("/supportTickets");
      const tickets=Object.entries(rows||{}).filter(([,t])=>t&&t.uid===user.uid).map(([id,t])=>({id,...t})).sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
      return json(res,200,{tickets});
    }

    if(mode!=="submit"||req.method!=="POST") return json(res,405,{error:"Method not allowed"});
    const body=req.body||{},subject=String(body.subject||"").trim(),message=String(body.message||"").trim(),category=String(body.category||"General").trim();
    if(subject.length<3||subject.length>120||message.length<10||message.length>5000) return json(res,400,{error:"Please enter a subject and a message of 10–5000 characters."});
    const ticket={uid:user.uid,email:user.email,displayName:user.displayName,source:"Website",category:category.slice(0,40),subject,message,status:"Open",createdAt:Date.now(),replies:[]};
    const saved=await db("/supportTickets",{method:"POST",body:JSON.stringify(ticket)});
    return json(res,201,{ok:true,ticketId:saved.name,ticket});
  }catch(e){
    console.error("Support API error:",e);
    const message=mode==="admin"?"Admin support service is temporarily unavailable":mode==="my"?"Support history is temporarily unavailable.":"Support service is temporarily unavailable. Please try again later.";
    return json(res,503,{error:message});
  }
};

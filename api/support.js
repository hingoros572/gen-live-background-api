const {db,verifyUser,json,cors}=require("./_lib/firebase");
module.exports=async function(req,res){
  cors(req,res);
  if(req.method==="OPTIONS") return res.status(204).end();
  if(req.method!=="POST") return json(res,405,{error:"Method not allowed"});
  try{
    const user=await verifyUser(req);if(!user)return json(res,401,{error:"Please log in again to submit a support request."});
    const body=req.body||{},subject=String(body.subject||"").trim(),message=String(body.message||"").trim(),category=String(body.category||"General").trim();
    if(subject.length<3||subject.length>120||message.length<10||message.length>5000)return json(res,400,{error:"Please enter a subject and a message of 10–5000 characters."});
    const ticket={uid:user.uid,email:user.email,displayName:user.displayName,source:"Website",category:category.slice(0,40),subject,message,status:"Open",createdAt:Date.now(),replies:[]};
    const saved=await db("/supportTickets",{method:"POST",body:JSON.stringify(ticket)});
    return json(res,201,{ok:true,ticketId:saved.name,ticket});
  }catch(e){return json(res,503,{error:"Support service is temporarily unavailable. Please try again later."});}
};

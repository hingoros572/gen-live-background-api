const {db,verifyUser,json,cors}=require("./_lib/firebase");
const ADMIN_UID="GZ4WxlpK8cdlKKOFAHZ1pbMi9Wn1";
const now=()=>Date.now();
module.exports=async function handler(req,res){
 cors(req,res); if(req.method==="OPTIONS")return res.status(204).end();
 if(req.method!=="POST")return json(res,405,{error:"Method not allowed"});
 try{
  const user=await verifyUser(req); if(!user)return json(res,401,{error:"Login required"});
  const body=req.body||{}; const action=String(body.action||"");
  if(action==="status"){
   const invite=await db("/verificationInvites/"+user.uid);
   const app=await db("/verificationApplications/"+user.uid);
   return json(res,200,{invited:!!(invite&&invite.active===true),invite:invite?{createdAt:invite.createdAt,expiresAt:invite.expiresAt}:null,application:app||null});
  }
  if(action==="invite"){
   if(user.uid!==ADMIN_UID)return json(res,403,{error:"Admin only"});
   const target=String(body.userId||"").trim(); if(!target)return json(res,400,{error:"User ID required"});
   const invite={active:true,createdAt:now(),createdBy:user.uid,expiresAt:now()+30*24*60*60*1000};
   await db("/verificationInvites/"+encodeURIComponent(target),{method:"PUT",body:JSON.stringify(invite)});
   await db("/notifications/"+encodeURIComponent(target),{method:"POST",body:JSON.stringify({type:"verification_invite",actorId:user.uid,actorUsername:"Gen Video Live Admin",text:"You are invited to apply for Gen Video Live Blue Tick verification. Open this notification to complete your application.",createdAt:now(),read:false})});
   return json(res,200,{ok:true});
  }
  if(action==="submit"){
   const invite=await db("/verificationInvites/"+user.uid);
   if(!invite||invite.active!==true||Number(invite.expiresAt||0)<now())return json(res,403,{error:"A valid admin invitation is required"});
   const old=await db("/verificationApplications/"+user.uid);
   if(old&&old.status==="approved")return json(res,409,{error:"Account already verified"});
   const required=["legalName","username","dateOfBirth","country","city","currentAddress","permanentAddress","mobile","email","documentType","documentNumber","reason"];
   for(const k of required)if(!String(body[k]||"").trim())return json(res,400,{error:"Missing required field: "+k});
   if(!["CNIC","Passport"].includes(body.documentType))return json(res,400,{error:"Invalid document type"});
   const docs=body.documents||{};
   if(!docs.front||!docs.back||!docs.profilePhoto)return json(res,400,{error:"Private document uploads are required"});
   const record={userId:user.uid,legalName:String(body.legalName).trim(),username:String(body.username).trim(),dateOfBirth:String(body.dateOfBirth),country:String(body.country).trim(),city:String(body.city).trim(),currentAddress:String(body.currentAddress).trim(),permanentAddress:String(body.permanentAddress).trim(),mobile:String(body.mobile).trim(),email:String(body.email).trim(),documentType:body.documentType,documentNumber:String(body.documentNumber).trim(),documents:{front:String(docs.front),back:String(docs.back),profilePhoto:String(docs.profilePhoto)},reason:String(body.reason).trim(),consent:true,status:"pending_review",paymentStatus:"not_requested",submittedAt:now(),updatedAt:now(),reviewHistory:[...(old?.reviewHistory||[]),{action:"submitted",at:now(),by:user.uid}]};
   await db("/verificationApplications/"+user.uid,{method:"PUT",body:JSON.stringify(record)});
   return json(res,200,{ok:true,status:record.status});
  }
  if(action==="review"){
   if(user.uid!==ADMIN_UID)return json(res,403,{error:"Admin only"});
   const target=String(body.userId||""); const app=await db("/verificationApplications/"+encodeURIComponent(target));
   if(!app)return json(res,404,{error:"Application not found"});
   const status=String(body.status||"");
   if(!["approved","rejected","more_info_required"].includes(status))return json(res,400,{error:"Invalid review status"});
   const updated={...app,status,adminComment:String(body.comment||""),updatedAt:now(),reviewHistory:[...(app.reviewHistory||[]),{action:status,comment:String(body.comment||""),at:now(),by:user.uid}]};
   await db("/verificationApplications/"+encodeURIComponent(target),{method:"PUT",body:JSON.stringify(updated)});
   if(status==="approved")await db("/verifiedUsers/"+encodeURIComponent(target),{method:"PUT",body:JSON.stringify({verified:true,verifiedAt:now(),source:"admin_approval"})});
   await db("/notifications/"+encodeURIComponent(target),{method:"POST",body:JSON.stringify({type:"verification_update",actorId:user.uid,actorUsername:"Gen Video Live Admin",text:"Your Blue Tick application status: "+status+(body.comment?" — "+body.comment:""),createdAt:now(),read:false})});
   return json(res,200,{ok:true,status});
  }
  return json(res,400,{error:"Unknown action"});
 }catch(e){return json(res,500,{error:e.message||"Verification service error"});}
};

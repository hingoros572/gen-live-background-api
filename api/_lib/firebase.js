const crypto = require("crypto");
const DB = process.env.FIREBASE_DATABASE_URL || "https://gen-video-live-default-rtdb.asia-southeast1.firebasedatabase.app";
let cachedToken = null, cachedUntil = 0;
function serviceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT is not configured");
  const account = JSON.parse(raw);
  if (!account.client_email || !account.private_key) throw new Error("Invalid Firebase service account");
  return account;
}
function b64(value) { return Buffer.from(value).toString("base64url"); }
async function adminToken() {
  if (cachedToken && Date.now() < cachedUntil) return cachedToken;
  const account = serviceAccount(), now = Math.floor(Date.now()/1000);
  const unsigned = b64(JSON.stringify({alg:"RS256",typ:"JWT"})) + "." + b64(JSON.stringify({
    iss:account.client_email,sub:account.client_email,aud:"https://oauth2.googleapis.com/token",
    iat:now,exp:now+3600,scope:"https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email"
  }));
  const signer = crypto.createSign("RSA-SHA256"); signer.update(unsigned);
  const assertion = unsigned + "." + signer.sign(account.private_key,"base64url");
  const response = await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion})});
  const data = await response.json();
  if (!response.ok || !data.access_token) throw new Error(data.error_description || "Firebase admin authentication failed");
  cachedToken=data.access_token; cachedUntil=Date.now()+Math.max(60,(data.expires_in||3600)-120)*1000;
  return cachedToken;
}
async function db(path, options={}) {
  const token=await adminToken();
  const response=await fetch(DB+path+".json",{...options,headers:{...(options.headers||{}),Authorization:"Bearer "+token,"Content-Type":"application/json"}});
  const data=await response.json().catch(()=>null);
  if(!response.ok) throw new Error(data?.error||"Firebase database request failed");
  return data;
}

async function dbTransaction(path, updater, maxAttempts=8) {
  const token=await adminToken();
  const url=DB+path+".json";
  for(let attempt=0;attempt<maxAttempts;attempt++){
    const read=await fetch(url,{headers:{Authorization:"Bearer "+token,"X-Firebase-ETag":"true"}});
    const current=await read.json().catch(()=>null);
    if(!read.ok)throw new Error(current?.error||"Firebase transaction read failed");
    const etag=read.headers.get("ETag");
    const next=updater(current);
    if(next===undefined)return {committed:false,value:current};
    const write=await fetch(url,{method:"PUT",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json","If-Match":etag||"null_etag"},body:JSON.stringify(next)});
    const saved=await write.json().catch(()=>null);
    if(write.status===412)continue;
    if(!write.ok)throw new Error(saved?.error||"Firebase transaction write failed");
    return {committed:true,value:saved};
  }
  throw new Error("Firebase transaction conflicted too many times");
}

async function verifyUser(req) {
  const header=String(req.headers.authorization||"");
  const match=header.match(/^Bearer\s+(.+)$/i);
  if(!match) return null;
  const key=process.env.FIREBASE_WEB_API_KEY;
  if(!key) throw new Error("FIREBASE_WEB_API_KEY is not configured");
  const response=await fetch("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key="+encodeURIComponent(key),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({idToken:match[1]})});
  const data=await response.json();
  if(!response.ok || !data.users?.[0]) return null;
  const user=data.users[0];
  return {uid:user.localId,email:user.email||"",displayName:user.displayName||""};
}
function json(res,status,body){return res.status(status).setHeader("Content-Type","application/json; charset=utf-8").setHeader("Cache-Control","no-store").send(JSON.stringify(body));}
function cors(req,res){
  const origin=req.headers.origin||"";
  const allowed=["https://genvideolive.online","https://www.genvideolive.online"];
  if(allowed.includes(origin)) res.setHeader("Access-Control-Allow-Origin",origin);
  res.setHeader("Vary","Origin");res.setHeader("Access-Control-Allow-Methods","GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers","Content-Type, Authorization");
}
module.exports={db,dbTransaction,verifyUser,json,cors};

const fs=require('node:fs'),path=require('node:path');
// Keep the remote IDs already approved by clients. Isolated/test profiles stay isolated.
function libraryLocation({appData,userData,isolated=false}){
 const own=path.join(userData,'personal-library');
 const shared=path.join(appData,'Orbit Web Connector','library');
 if(isolated||fs.existsSync(path.join(own,'library.sqlite')))return own;
 return fs.existsSync(path.join(shared,'library.sqlite'))?shared:own;
}
module.exports={libraryLocation};

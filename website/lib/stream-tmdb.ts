export class TmdbResponseError extends Error {
 readonly status:number;
 constructor(status:number) {
  super('TMDB rejected a request.');
  this.status = status;
 }
}

export function tmdbRequest(key:string,path:string,clientSignal?:AbortSignal) {
 const url = new URL('https://api.themoviedb.org/3/' + path);
 const headers = new Headers({Accept:'application/json'});
 if (/^[a-f0-9]{32}$/i.test(key)) url.searchParams.set('api_key',key);
 else headers.set('Authorization','Bearer ' + key);
 const deadline = AbortSignal.timeout(8000);
 // Workers supports manual redirects. The callers reject 3xx responses, preserving the credential's origin.
 const options:RequestInit = {headers,redirect:'manual',signal:clientSignal ? AbortSignal.any([clientSignal,deadline]) : deadline};
 return {url,options};
}

export function tmdbIssue(error:unknown) {
 const status = error instanceof TmdbResponseError ? error.status : 0;
 if (status === 401 || status === 403) return {status:422,error:'TMDB rejected the saved key. In Settings, enter your TMDB v3 API key or API Read Access Token, then test the connection.'};
 if (status === 429) return {status:429,error:'TMDB is rate limiting requests. Wait a moment and try again.'};
 return {status:502,error:'TMDB is temporarily unavailable. Try again, or use Test TMDB in Settings to check your connection.'};
}

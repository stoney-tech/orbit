if(new URLSearchParams(location.search).has('player')){
 document.documentElement.classList.add('playback');
 const back=document.querySelector('[data-action="close"]');
 back.title='Back to catalog';
 back.setAttribute('aria-label','Back to catalog');
}
const input=document.querySelector('input'),status=document.querySelector('output');
function command(action,url){return window.browserToolbar.command(action,url).catch(error=>{status.textContent=error.message;});}
document.querySelector('form').addEventListener('submit',event=>{event.preventDefault();void command('open',input.value);});
for(const button of document.querySelectorAll('[data-action]'))button.addEventListener('click',()=>void command(button.dataset.action));
window.browserToolbar.state(({url,filtered})=>{if(url)input.value=url;status.textContent=filtered?'Ads and trackers blocked':'Popup blocking only';});
window.browserToolbar.focusAddress(()=>{input.focus();input.select();});

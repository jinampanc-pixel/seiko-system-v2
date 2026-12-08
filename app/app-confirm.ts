"use client";
import './label-set-name.css';

/** Only browser/OS-owned prompts, such as closing a tab, remain native. */
function appDialog(message:string,kind:'confirm'|'notice'|'prompt',initial=''):Promise<string|null>{
 return new Promise(resolve=>{
  const previous=document.activeElement as HTMLElement|null,dialog=document.createElement('dialog');
  dialog.className='labelSetNameDialog documentSaveChoice appConfirmation';
  const heading=kind==='prompt'?'Enter Details':kind==='notice'?'Notice':'Confirm Action';dialog.setAttribute('aria-label',heading);
  const header=document.createElement('header'),title=document.createElement('h2'),close=document.createElement('button'),body=document.createElement('p'),actions=document.createElement('div'),cancel=document.createElement('button'),confirm=document.createElement('button'),input=document.createElement('input');
  title.textContent=heading;close.textContent='×';close.setAttribute('aria-label','Close Confirmation');body.textContent=message;cancel.textContent='Cancel';confirm.textContent=kind==='notice'?'OK':'Continue';confirm.className='primary';input.value=initial;input.setAttribute('aria-label','Value');
  let finished=false;const finish=(value:string|null)=>{if(finished)return;finished=true;dialog.close();dialog.remove();previous?.focus();resolve(value);};
  close.onclick=cancel.onclick=()=>finish(null);confirm.onclick=()=>finish(kind==='prompt'?input.value:'yes');dialog.oncancel=event=>{event.preventDefault();event.stopPropagation();finish(null);};dialog.onkeydown=event=>{if(event.key==='Escape')event.stopPropagation();if(event.key==='Enter'&&event.target===input){event.preventDefault();finish(input.value);}};
  header.append(title,close);if(kind!=='notice')actions.append(cancel);actions.append(confirm);dialog.append(header,body);if(kind==='prompt')dialog.append(input);dialog.append(actions);document.body.append(dialog);dialog.showModal();(kind==='prompt'?input:kind==='notice'?confirm:cancel).focus();
 });
}
export function appConfirm(message:string){return appDialog(message,'confirm').then(value=>value!==null);}
export function appNotice(message:string){return appDialog(message,'notice').then(()=>{});}
export function appPrompt(message:string,initial=''){return appDialog(message,'prompt',initial);}

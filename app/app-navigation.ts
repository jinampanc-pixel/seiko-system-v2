"use client";
import { useCallback, useContext, useEffect, useReducer } from 'react';
import { NavigationActive } from './retained-screen';
import type { Module } from './lib/foundation';
import {appConfirm} from './app-confirm';
let navigationDepth=0;
let navigationPending=false;
export function appNavigationApproved(){return navigationDepth>0;}
export function requestAppNavigation(action:()=>void){
 if(navigationDepth||typeof window==='undefined'){action();return;}
 if(navigationPending)return;
 const messages:string[]=[];
 const allowed=window.dispatchEvent(new CustomEvent('jinam:before-navigation',{cancelable:true,detail:{messages}}));
 const run=()=>{navigationDepth++;try{action();}finally{navigationDepth--;}};
 if(allowed){run();return;}
 if(messages.length){navigationPending=true;void appConfirm([...new Set(messages)].join('\n')).then(yes=>{navigationPending=false;if(yes)run();}).finally(()=>{navigationPending=false;});}
}
export function useUnsavedNavigation(dirty:boolean,message='Leave without saving these changes?'){
 const active=useContext(NavigationActive);
 useEffect(()=>{if(!dirty||!active)return;const leave=(event:Event)=>{event.preventDefault();(event as CustomEvent<{messages?:string[]}>).detail?.messages?.push(message);};const unload=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};window.addEventListener('jinam:before-navigation',leave);window.addEventListener('beforeunload',unload);return()=>{window.removeEventListener('jinam:before-navigation',leave);window.removeEventListener('beforeunload',unload);};},[dirty,message,active]);
}
type State={current:Module;history:Module[]};
export function moduleNavigation(state:State,action:{type:'open'|'back'|'reset'|'replace';module?:Module}):State{
 if(action.type==='reset')return {current:action.module||'home',history:[]};
 if(action.type==='replace')return {...state,current:action.module||'home'};
 if(action.type==='back')return {current:state.history.at(-1)||'home',history:state.history.slice(0,-1)};
 if(!action.module||action.module===state.current)return state;
 return {current:action.module,history:[...state.history,state.current].slice(-30)};
}
export function useModuleNavigation(){
 const [state,dispatch]=useReducer(moduleNavigation,{current:'home',history:[]});
 const open=useCallback((module:Module,options?:{preserveDraft?:boolean})=>{const change=()=>dispatch({type:options?.preserveDraft?'replace':'open',module});if(options?.preserveDraft)change();else requestAppNavigation(change);},[]);
 const back=useCallback(()=>requestAppNavigation(()=>dispatch({type:'back'})),[]);
 const reset=useCallback(()=>dispatch({type:'reset'}),[]);
 return {module:state.current,setModule:open,back,reset,restore:(module:Module)=>dispatch({type:'replace',module}),backLabel:'← Back'};
}

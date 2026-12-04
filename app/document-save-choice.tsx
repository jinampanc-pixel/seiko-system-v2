"use client";
import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import './label-set-name.css';
export type SaveChoice='save'|'skip'|'cancel';
export function useDocumentSaveChoice(){
 const [question,setQuestion]=useState<{title:string;duplicate?:string}|null>(null),dialog=useRef<HTMLDialogElement>(null),answer=useRef<((value:SaveChoice)=>void)|null>(null);
 const finish=(value:SaveChoice)=>{answer.current?.(value);answer.current=null;setQuestion(null);};
 useEffect(()=>{if(question&&!dialog.current?.open)dialog.current?.showModal();},[question]);
 useEffect(()=>()=>{answer.current?.('cancel');answer.current=null;},[]);
 const askSaveChoice=(title:string,duplicate?:string)=>new Promise<SaveChoice>(resolve=>{answer.current?.('cancel');answer.current=resolve;setQuestion({title,duplicate});});
 const saveChoiceDialog=question?createPortal(<dialog ref={dialog} className="labelSetNameDialog documentSaveChoice" aria-label={question.duplicate?'Replace Saved Document':'Save Document'} onCancel={e=>{e.preventDefault();finish('cancel');}} onKeyDown={e=>{if(e.key==='Escape')e.stopPropagation();}}><header><h2>{question.duplicate?'Already Saved':'Save In App?'}</h2><button type="button" aria-label="Close Save Choice" onClick={()=>finish('cancel')}>×</button></header><p>{question.duplicate||question.title}</p><div><button type="button" className="secondary" onClick={()=>finish('skip')}>{question.duplicate?'Don’t Replace':'Don’t Save'}</button><button type="button" className="primary" onClick={()=>finish('save')}>{question.duplicate?'Replace':'Save'}</button></div></dialog>,document.body):null;
 return {askSaveChoice,saveChoiceDialog};
}

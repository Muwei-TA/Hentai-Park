import {confirmAction} from '@hentai-park/design-system';
import {useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import {api,allPages,ApiError,type Source} from './api.js';
import {errorMessage} from './page-ui.js';
import {usePreferences} from './preferences.js';
import {t} from './i18n.js';
import {clearSiteResponseTimes, measureSiteResponseTimes, siteResponseTimes} from './site-speed.js';

type Snapshot={settings:Record<string,unknown>;version:number};
const ids=(value:unknown):string[]=>Array.isArray(value)?value.filter((item):item is string=>typeof item==='string'):[];
export function useHomePreferences(){
  const {confirmed} = usePreferences();
  const [snapshot,setSnapshot]=useState<Snapshot>(confirmed);
  const latest=useRef<Snapshot>(confirmed);
  const [loading,setLoading]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState('');
  const alive=useRef(true),busy=useRef(false);
  const accept=(value:Snapshot)=>{if(alive.current&&value.version>=latest.current.version){latest.current=value;setSnapshot(value);}};
  const reload=async()=>{setLoading(true);try{accept(await api.settings());if(alive.current)setError('');}catch(reason){if(alive.current)setError(errorMessage(reason));throw reason;}finally{if(alive.current)setLoading(false);}};
  useEffect(() => {
    alive.current = true;
    accept(confirmed);
    return () => { alive.current = false; };
  }, [confirmed]);
  const save=async(key:'homeSourceOrder'|'homeHiddenSources',change:(values:string[])=>string[])=>{
    if(busy.current)throw Error(t('正在保存，请稍候。'));
    busy.current=true;setSaving(true);setError('');
    try{
      const before=latest.current;const values=change(ids(before.settings[key]));
      const result=await api.updateSettings({[key]:values},before.version);
      accept({settings:{...before.settings,...result.settings},version:result.version});
    }catch(reason){
      if(reason instanceof ApiError&&reason.status===409){await reload().catch(()=>undefined);const conflict=Error(t('首页偏好已在其他页面变更，请确认后重新保存。'));if(alive.current)setError(conflict.message);throw conflict;}
      if(alive.current)setError(errorMessage(reason));throw reason;
    }finally{busy.current=false;if(alive.current)setSaving(false);}
  };
  return {order:ids(snapshot?.settings.homeSourceOrder),hidden:ids(snapshot?.settings.homeHiddenSources),loading,error,saving,reload,
    chooseSource:(source:string)=>save('homeSourceOrder',values=>[source,...values.filter(value=>value!==source)]),
    toggleHidden:(source:string)=>save('homeHiddenSources',values=>values.includes(source)?values.filter(value=>value!==source):[...values,source])};
}

export function HomeSourcePicker({ sources, preferences, label }: {
  sources: Source[];
  preferences: ReturnType<typeof useHomePreferences>;
  label?: string;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [selected, setSelected] = useState<string>();
  const [error, setError] = useState('');
  const available = sources.filter(source => source.enabled && source.installed !== false);
  const title = label ?? t('选择展示站点');
  const open = selected !== undefined;
  useLayoutEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  const choose = () => {
    setError('');
    setSelected(preferences.order.find(id => available.some(source => source.source === id)) ?? available[0]?.source);
  };
  const save = async () => {
    if (!selected || preferences.saving) return;
    try {
      await preferences.chooseSource(selected);
      dialog.current?.close();
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  return (
    <>
      <button
        ref={trigger} type="button" className="home-source-picker-trigger"
        aria-label={title} title={title} disabled={preferences.loading || !available.length} onClick={choose}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6m-6 0v6" />
        </svg>
      </button>
      {open && (
        <dialog
          ref={dialog} className="home-source-dialog" aria-labelledby={titleId}
          onCancel={event => { if (preferences.saving) event.preventDefault(); }}
          onClose={() => { setSelected(undefined); trigger.current?.focus({ preventScroll: true }); }}
        >
          <form onSubmit={event => { event.preventDefault(); void save(); }}>
            <h2 id={titleId}>{title}</h2>
            <p>{t('所选站点将在此内容域中优先展示。')}</p>
            <fieldset disabled={preferences.saving}>
              <legend>{t('站点')}</legend>
              {available.map(source => (
                <label key={source.source}>
                  <input
                    type="radio" name={titleId} value={source.source}
                    checked={selected === source.source} onChange={() => setSelected(source.source)}
                  />
                  {String(source.manifest?.name ?? source.source)}
                </label>
              ))}
            </fieldset>
            {error && <p role="alert">{error}</p>}
            <div className="action-row">
              <button type="button" className="chip" disabled={preferences.saving} onClick={() => dialog.current?.close()}>
                {t('取消')}
              </button>
              <button className="primary-link" disabled={preferences.saving || !available.some(source => source.source === selected)}>
                {t(preferences.saving ? '正在保存…' : '保存')}
              </button>
            </div>
          </form>
        </dialog>
      )}
    </>
  );
}

export function SourceOrderPreferences({settings,onChange}:{settings:Record<string,unknown>;onChange:(patch:Record<string,unknown>)=>void}){
 const [sources,setSources]=useState<Source[]>([]),[error,setError]=useState('');
 const active=useRef<AbortController | null>(null);
 const [progress,setProgress]=useState<{done:number;total:number}>();
 const [times,setTimes]=useState(siteResponseTimes);
 useEffect(()=>()=>{const current=active.current;active.current=null;current?.abort();},[]);
 const clear=()=>{clearSiteResponseTimes();setTimes(undefined);};
 const measure=async()=>{
   if(active.current)return;
   const request=new AbortController();
   active.current=request;
   try {
     await measureSiteResponseTimes(sources,request.signal,(done,total)=>setProgress({done,total}));
     if(!request.signal.aborted)setTimes(siteResponseTimes());
   } catch(reason) {
     if(!request.signal.aborted)setError(errorMessage(reason));
   } finally {
     if(active.current===request){active.current=null;setProgress(undefined);}
   }
 };
 useEffect(()=>{void allPages(api.sources).then(setSources).catch(reason=>setError(errorMessage(reason)));},[]);
 const saved=ids(settings.homeSourceOrder);
 const position=new Map(saved.map((id,index)=>[id,index]));
 const ordered=[...sources].sort((a,b)=>(position.get(a.source)??Number.MAX_SAFE_INTEGER)-(position.get(b.source)??Number.MAX_SAFE_INTEGER)||(a.defaultOrder??Number.MAX_SAFE_INTEGER)-(b.defaultOrder??Number.MAX_SAFE_INTEGER)||a.source.localeCompare(b.source));
 const move=(index:number,direction:number)=>{const next=ordered.map(item=>item.source);[next[index],next[index+direction]]=[next[index+direction]!,next[index]!];clear();onChange({homeSourceOrder:next});};
 const reset=async()=>{
   const confirmed=await confirmAction({title:t('恢复站点默认顺序'),description:t('将替换当前手动排列的站点顺序，是否继续？'),confirmLabel:t('恢复')});
   if(confirmed){clear();onChange({homeSourceOrder:[]});}
 };
 return (
   <fieldset>
     <legend>{t('站点顺序')}</legend>
     <p>{t('使用按钮调整首页各域中的站点顺序。')}</p>
     <div className="action-row">
       {progress ? <>
         <span role="status">{t('正在探测：{done}/{total}',progress)}</span>
         <button type="button" className="chip" onClick={()=>active.current?.abort()}>{t('取消探测')}</button>
       </> : <>
         <button type="button" className="chip" disabled={!sources.length} onClick={()=>void measure()}>{t('测速并自动排序')}</button>
         {times && <button type="button" className="chip" onClick={clear}>{t('恢复原显示顺序')}</button>}
       </>}
       <button type="button" className="chip" disabled={!!progress || !saved.length} onClick={()=>void reset()}>{t('恢复站点默认顺序')}</button>
     </div>
     {error?<p role="status">{error}</p>:null}
     {ordered.map((source,index)=>{
       const name=String(source.manifest?.name??source.source);
       return <div className="action-row" key={source.source}>
         <span>{name}</span>
         {times?.has(source.source) && <small>{times.get(source.source)} ms</small>}
         <button type="button" className="chip" disabled={!!progress || index===0} aria-label={name+' '+t('上移')} onClick={()=>move(index,-1)}>{t('上移')}</button>
         <button type="button" className="chip" disabled={!!progress || index===ordered.length-1} aria-label={name+' '+t('下移')} onClick={()=>move(index,1)}>{t('下移')}</button>
       </div>;
     })}
   </fieldset>
 );
}

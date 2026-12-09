import {custody,settings} from '../config.mjs';

/** Provide short, time-bounded pickup options at the declared custody point. */
export function proposeHandover(found,now=new Date()){
  const tomorrow=new Date(now);
  tomorrow.setUTCDate(tomorrow.getUTCDate()+1);
  const date=tomorrow.toISOString().slice(0,10);
  const point=found.custody==='with-me'?'Staffed campus security desk':custody[found.custody]+' · '+settings.zones[found.zone].label;
  return {point,windows:[date+' 10:00-12:00 local',date+' 14:00-16:00 local'],
    checklist:['Use the staffed pickup point.','Bring campus identification if required.','Confirm the item with the desk attendant before collecting.'],
    selected:null};
}

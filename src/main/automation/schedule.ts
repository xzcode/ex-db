import {CronExpressionParser} from 'cron-parser'
import {automationError,automationTime,normalizeAutomationSchedule,type AutomationSchedule} from '../../shared/automation'

/** Five-field local wall-clock Cron. Fresh iterators preserve the IANA zone
 * across DST; no reset(), host-zone assumption, random H, or seconds field. */
export function validateAutomationSchedule(input:unknown):AutomationSchedule{
 const schedule=normalizeAutomationSchedule(input)
 if(schedule.kind==='cron'){
  try{
   new Intl.DateTimeFormat('en-US',{timeZone:schedule.timezone}).format(0)
   // A stable ordinary year validates impossible dates as well as syntax.
   CronExpressionParser.parse(schedule.expression,{tz:schedule.timezone,currentDate:new Date('2024-01-01T00:00:00Z')}).next()
  }catch{throw automationError('Cron 表达式或 IANA 时区无效')}
 }
 return schedule
}

/** Strictly after `after`, including a future startAt when it is a match.
 * `anchor` is the saved definition's updatedAt for interval schedules. */
export function nextAutomationTime(schedule:AutomationSchedule,after:number,anchor=after):number|undefined{
 automationTime(after);automationTime(anchor)
 if(schedule.kind==='manual'||schedule.endAt!==undefined&&after>=schedule.endAt)return
 let next:number
 if(schedule.kind==='interval'){
  const origin=schedule.startAt??anchor,period=schedule.minutes*60000
  next=origin>after?origin:origin+(Math.floor((after-origin)/period)+1)*period
 }else{
  const cursor=Math.max(after,(schedule.startAt??0)-1)
  try{next=CronExpressionParser.parse(schedule.expression,{tz:schedule.timezone,currentDate:new Date(cursor)}).next().getTime()}
  catch{throw automationError('无法计算 Cron 的下一次执行时间')}
 }
 if(!Number.isSafeInteger(next)||next>8640000000000000)return
 if(schedule.endAt!==undefined&&next>schedule.endAt)return
 return next
}

export function automationSchedulePreview(input:unknown,from=Date.now(),anchor=from):number[]{
 const schedule=validateAutomationSchedule(input),result:number[]=[]
 let cursor=automationTime(from)
 for(let i=0;i<5;i++){
  const next=nextAutomationTime(schedule,cursor,anchor)
  if(next===undefined)break
  result.push(next);cursor=next
 }
 return result
}

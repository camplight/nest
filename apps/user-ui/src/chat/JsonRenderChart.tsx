// BarGraph/LineGraph of a json-render block (spec 7.7), drawn with Recharts as upstream does. JsonRenderBlock loads
// this module lazily, so Recharts is downloaded only when a chart appears. Marks use currentColor and the grid and
// labels use the chat's theme tokens, so charts follow light and dark mode.
import {Bar,BarChart,CartesianGrid,Line,LineChart,ResponsiveContainer,Tooltip,XAxis,YAxis} from 'recharts';
import type {ChartPoint} from './json-render';

const TOOLTIP={background:'var(--color-popover)',color:'var(--color-popover-foreground)',border:'1px solid var(--color-border)',borderRadius:8,fontSize:12};
const TICK={fontSize:11};

export default function JsonRenderChart({kind,points}:{kind:'bar'|'line';points:ChartPoint[]}):JSX.Element{
 const axes=<>
  <CartesianGrid strokeDasharray="3 3" vertical={false}/>
  <XAxis dataKey="label" tick={TICK} tickLine={false} interval="preserveStartEnd"/>
  <YAxis tick={TICK} tickLine={false} axisLine={false} width={48}/>
  <Tooltip contentStyle={TOOLTIP} cursor={{fillOpacity:.08}} formatter={value=>[typeof value==='number'?value.toLocaleString():String(value),'Value']}/>
 </>;
 return <div aria-hidden="true" className="h-56 w-full text-primary dark:text-(--nest-accent) [&_.recharts-cartesian-grid_line]:stroke-border [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-cartesian-axis-line]:stroke-border">
  <ResponsiveContainer width="100%" height="100%">
   {kind==='bar'
    ?<BarChart data={points} margin={{top:8,right:8,left:0,bottom:0}}>{axes}<Bar dataKey="value" fill="currentColor" radius={[4,4,0,0]} isAnimationActive={false}/></BarChart>
    :<LineChart data={points} margin={{top:8,right:8,left:0,bottom:0}}>{axes}<Line type="monotone" dataKey="value" stroke="currentColor" strokeWidth={2.5} dot={{r:3,fill:'currentColor'}} activeDot={{r:5}} isAnimationActive={false}/></LineChart>}
  </ResponsiveContainer>
 </div>;
}

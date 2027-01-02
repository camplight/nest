import type {Project} from './contract';

type Props = {
  project:Project; label:string; fallback:string; value?:string; change:(name:string)=>void;
  allowed?:string[]; hint?:string;
};

export function AgentField({project,label,fallback,value,change,allowed,hint}:Props) {
  if (!project.agents?.length) return null;
  return <label className="field">
    <span>{label}</span>
    <select aria-label={label} value={value ?? ''} onChange={event=>change(event.target.value)}>
      <option value="">{fallback}</option>
      {project.agents.filter(agent=>!allowed || allowed.includes(agent)).map(agent=>
        <option key={agent} value={agent}>{agent}</option>)}
    </select>
    {hint && <small>{hint}</small>}
  </label>;
}

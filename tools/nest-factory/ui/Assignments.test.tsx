import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup as render} from 'react-dom/server';
import {NodeSettings,WorkflowSettings} from './Inspector';
import {Launch} from './Launch';
import {assign, edit, type State} from './model';

function fixture() {
  const state:State={
    project:{id:'qa',title:'QA',notice:'',agents:['Intake','Sorter','Auditor'],roles:[
      {id:'receive',agent:'Intake',title:'Receive',description:'',dispatch:'source',sources:[]},
    ]},
    definition:{schemaVersion:2,project:'qa',workflows:[{
      id:'daily',kind:'receive',title:'Daily',entry:'check',assignee:'Sorter',edges:[],
      nodes:[{id:'check',action:'check',title:'Check',config:{},approval:true}],
    }]},
    catalog:[{action:'check',agent:'rules',title:'Check',approval:true,description:'',ports:[],fields:[],kinds:['receive']}],
    dispatch:[{workflow:'daily',sources:[]}], engine:{online:true,agents:[],nextFireAt:null},
    repo:'',revision:'r1',connections:[],runs:[],reports:[],
  };
  const workflows=state.definition.workflows, flow=workflows[0];
  return {state,flow,workflows,edit:noop,select:noop,add:noop};
}

const noop=()=>{};
const launch=(state:State)=>render(<Launch state={state} request={{kind:'launch',role:'receive',revision:state.revision}}
  disabled={false} dispatch={noop}/>);

describe('Nest agent assignment',()=>{
  it('distinguishes role defaults, workflow owners and action defaults',()=>{
    const props=fixture(), item=props.state.catalog[0], node=props.flow.nodes[0];
    const workflow=render(<WorkflowSettings {...props} checking={false} erase={noop} copy={noop}/>);
    expect(workflow).toContain('Role default · Intake');
    expect(workflow).toMatch(/value="Sorter" selected/);
    const step=()=>render(<NodeSettings {...props} item={item} node={node}/>);
    expect(step()).toContain('Workflow · Sorter');
    item.defaultAssignee='Auditor';
    expect(step()).toContain('Action default · Auditor');
    expect(step()).toContain('Approval required');
  });

  it('clears explicit pins without mutating the saved definition',()=>{
    const {state,flow}=fixture();
    const {definition}=edit(state,d=>{
      assign(d.workflows[0],'');
      assign(d.workflows[0].nodes[0],'Auditor');
    });
    expect(definition.workflows[0]).not.toHaveProperty('assignee');
    expect(definition.workflows[0].nodes[0].assignee).toBe('Auditor');
    expect(flow.assignee).toBe('Sorter');
    expect(flow.nodes[0]).not.toHaveProperty('assignee');
  });

  it('limits one-off choices to eligible project agents, leaving legacy projects unchanged',()=>{
    const {state}=fixture();
    state.dispatch[0].allowedAgents=['Intake','Sorter','Unknown'];
    for (const kind of ['source','record'] as const) {
      state.project.roles[0].dispatch=kind;
      const markup=launch(state);
      expect(markup).toContain('Agent for this run');
      expect(markup).toContain('Workflow · Sorter');
      expect(markup).toContain('Intake');
      expect(markup).not.toMatch(/Unknown|Auditor/);
    }
    delete state.project.agents;
    expect(launch(state)).not.toContain('Agent for this run');
  });
});

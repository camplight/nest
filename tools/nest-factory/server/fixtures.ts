import {invalid} from './protocol';

export const project = {
  id: 'studio',
  title: 'Studio',
  roles: [
    {
      id: 'measure',
      agent: 'Meter',
      schedule: {enabled: false, days: [4], time: '09:45', timezone: 'UTC', source: 'local'},
    },
    {id: 'draft', agent: 'Writer'},
  ],
};
export function validateDispatch(role: string, input: Record<string, unknown>) {
  const valid = role === 'measure' ? input.source === 'local' : !!input.recordId && !!input.reportId;
  if (!valid || 'command' in input || !input.revision || !input.requestId) throw invalid('Invalid project dispatch');
}

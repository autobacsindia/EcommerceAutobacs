import { render, screen, fireEvent } from '@testing-library/react';
import { WaplifyAgentCell, agentLabel, type AgentLinks } from './WaplifyAgentPicker';

const links: AgentLinks = {
  configured: true,
  agents: [
    { agentId: 'wa-1', name: 'Akash', email: 'a@x.test', linkedTo: 'Akash Raj' },
    { agentId: 'wa-2', name: 'Nevin', email: 'n@x.test', linkedTo: null },
  ],
  people: [
    { userId: 'u1', name: 'Akash Raj', agentId: 'wa-1', agentName: 'Akash', how: 'linked' },
    { userId: 'u2', name: 'Nevin GTM', agentId: null, agentName: '', how: null },
  ],
};

describe('WaplifyAgentCell', () => {
  it('says plainly when someone is not linked, and an agent taken by someone else cannot be picked', () => {
    const onSave = jest.fn();
    render(<WaplifyAgentCell userId="u2" links={links} saving={false} onSave={onSave} />);
    expect(screen.getByText(/Not linked: their WhatsApp chats/)).toBeInTheDocument();
    const taken = screen.getByRole('option', { name: 'Akash (linked to Akash Raj)' }) as HTMLOptionElement;
    expect(taken.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Waplify agent for Nevin GTM'), { target: { value: 'wa-2' } });
    expect(onSave).toHaveBeenCalledWith('u2', 'wa-2');
  });

  it('shows the current link and lets it be cleared', () => {
    const onSave = jest.fn();
    render(<WaplifyAgentCell userId="u1" links={links} saving={false} onSave={onSave} />);
    const select = screen.getByLabelText('Waplify agent for Akash Raj') as HTMLSelectElement;
    expect(select.value).toBe('wa-1');
    fireEvent.change(select, { target: { value: '' } });
    expect(onSave).toHaveBeenCalledWith('u1', null);
  });

  it('labels an agent by who holds it', () => {
    expect(agentLabel(links.agents[0], 'Akash Raj')).toBe('Akash');
    expect(agentLabel(links.agents[0], 'Nevin GTM')).toBe('Akash (linked to Akash Raj)');
  });
});

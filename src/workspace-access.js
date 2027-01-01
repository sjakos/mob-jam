import { WorkspaceSso } from './workspace-sso.js';
import { WorkspaceGuests } from './workspace-guests.js';

export function createWorkspaceAccess({store, issuer, testLoopback, roomExists, socialPilot = false, pilotRoomGuests = false}) {
  const sso = new WorkspaceSso(store,{testLoopback});
  const roomGuestsAllowed = id => socialPilot ? pilotRoomGuests : sso.guestAllowed(id);
  const guests = new WorkspaceGuests(store,{
    guestAllowed:roomGuestsAllowed, roomExists,
  });
  const memberAllowed = (workspaceId, principalId, evidence) =>
    !!principalId && (socialPilot ? store.authorize(principalId,workspaceId,'read') :
      sso.authorizeMember(workspaceId,principalId,evidence));

  function manage(path, principalId, evidence, data) {
    const match = path.match(/^\/api\/workspaces\/([a-f0-9-]+)\/(sso|guests)\/([a-z-]+)$/);
    if (!match) return;
    const [,id,section,operation] = match;
    if (section === 'sso' && operation === 'enforce') {
      const {staged} = sso.getPolicy(principalId,id);
      const stagedBy = sso.audit(principalId,id).filter(record => record.action === 'stage').at(-1)?.actor_id;
      if (!staged || stagedBy !== principalId || evidence?.issuer !== staged.issuer || evidence?.tenant !== staged.tenant)
        throw new Error('The owner who staged this policy must sign in under it before activation');
      sso.enforce(principalId,id);
      return {ok:true};
    }
    if (!memberAllowed(id,principalId,evidence)) throw new Error('Membership denied');
    if (section === 'sso') {
      if (operation === 'policy') return sso.getPolicy(principalId,id);
      if (operation === 'audit') return sso.audit(principalId,id);
      if (operation === 'stage') {
        if (data.issuer !== issuer) throw new Error('Provider issuer differs from the configured issuer');
        return sso.stagePolicy(principalId,id,data);
      }
      if (operation === 'rollback') sso.rollback(principalId,id);
      else if (operation === 'disable') sso.setPrincipalDisabled(principalId,id,data.principalId,data.disabled);
      else return;
    } else {
      if (operation === 'invite') return guests.invite(principalId,id,data.roomId,data);
      if (operation === 'conversion') return guests.approveConversion(principalId,id,data.sessionId,data.principalId,data.role,data.selection);
      if (operation === 'revoke') guests.revoke(principalId,id,data.sessionId);
      else if (operation === 'revoke-invite') guests.revokeInvitation(principalId,id,data.token);
      else return;
    }
    return {ok:true};
  }
  return {sso,guests,memberAllowed,roomGuestsAllowed,manage};
}

// A tab can outlive the localhost server. Never sync a stale tab into another room.
let scope;
export function bindGateway(group) {
  scope = group && JSON.stringify([group.url, group.room, group.identity]);
}
export function gatewayHeaders(token, type = 'application/json') {
  return {
    Authorization: 'Bearer ' + token,
    'Content-Type': type,
    ...(scope ? { 'X-Mob-Room': scope } : {}),
  };
}

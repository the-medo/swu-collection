// Fabricated client observations. No saved user sessions or game packets.
export function gamePackets(gameId: string, lobbyId: string, finalRound = 1) {
  const marine = { uuid: 'marine', id: '4317911650', type: 'basicUnit', hp: 3, power: 3 };
  const players = {
    away: {
      id: 'away',
      name: 'Other person',
      base: { uuid: 'secondBase', type: 'base', id: '1055085019', hp: 30 },
      leaders: [{ uuid: 'awayLeader', id: '8660874785', type: 'leader' }],
      cardPiles: {
        hand: [{ ...marine, id: 'private-card', uuid: 'hidden' }],
        resources: [{ id: 'secret', uuid: 'res' }],
      },
      numCardsInDeck: 44,
      availableResources: 1,
    },
    home: {
      id: 'home',
      name: 'Test player',
      base: { uuid: 'myBase', type: 'base', id: '8327910265', hp: 30 },
      leaders: [{ uuid: 'homeLeader', id: '4841169874', type: 'leader' }],
      hasInitiative: true,
      isActionPhaseActivePlayer: true,
      cardPiles: { hand: [marine, { ...marine, uuid: 'secondMarine' }], resources: [] },
      numCardsInDeck: 48,
      availableResources: 0,
    },
  };
  const home = { type: 'player', id: 'home', name: 'Test player' };
  const away = { type: 'player', id: 'away', name: 'Other person' };
  const card = { type: 'card', uuid: 'marine', id: marine.id };
  const initial = {
    totalAnimations: 0,
    animationOffset: 0,
    animationEpoch: 0,
    messageOffset: 0,
    totalMessages: 1,
    id: gameId,
    phase: 'setup',
    playerUpdate: 'Test player',
    format: 'premier',
    players,
    winners: [],
    newMessages: [{ message: [{ type: 'playerChat', id: 'home' }, 'private chat'] }],
    privateData: 'secret',
  };
  const action = {
    ...initial,
    phase: 'action',
    messageOffset: 1,
    totalMessages: 4,
    newMessages: [
      { message: [home, ' will keep their hand'] },
      { message: { alert: { type: 'notification', message: ['Round: 1 - Action Phase'] } } },
      { message: [home, ' plays ', card] },
    ],
    players: {
      ...players,
      home: {
        ...players.home,
        cardPiles: {
          groundArena: [marine],
          resources: [{ ...marine, uuid: 'secondMarine', exhausted: true }],
          hand: [],
        },
      },
    },
  };
  const end = {
    ...action,
    roundNumber: finalRound,
    winners: ['Test player'],
    messageOffset: 4,
    totalMessages: 5,
    newMessages: [{ message: [home, ' attacks ', away, "'s base with ", card] }],
    totalAnimations: 1,
    newAnimations: [
      {
        kind: 'damage',
        batch: 0,
        seq: 0,
        amount: 30,
        sourceCardIds: ['marine'],
        cardId: 'secondBase',
      },
    ],
    players: {
      ...action.players,
      away: { ...players.away, base: { ...players.away.base, damage: 30 } },
    },
  };
  const lobby = {
    id: lobbyId,
    users: [
      {
        id: 'home',
        minDeckSize: 50,
        deck: {
          leader: { internalName: '4841169874', id: 'SOR_014', count: 1 },
          base: { internalName: '8327910265', id: 'SOR_022', count: 1 },
          deck: [
            { internalName: '4317911650', id: 'SOR_095', count: 2 },
            { internalName: '1900571801', id: 'SOR_092', count: 1 },
          ],
          sideboard: [{ internalName: '6472095064', id: 'SOR_078', count: 2 }],
        },
      },
      { id: 'away', deck: { deck: [{ internalName: 'secret' }] } },
    ],
    winHistory: { gamesToWinMode: 'bestOfOne' },
    connectionLink: 'private URL',
  };
  return [lobby, initial, action, end].map(
    (data, i) => '42' + JSON.stringify([i ? 'gamestate' : 'lobbystate', data]),
  );
}

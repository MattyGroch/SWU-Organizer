import { describe, expect, it } from 'vitest';

import { planHome } from './homePlan';

describe('planHome', () => {
  it('puts copies in the binder while the pocket has room', () => {
    expect(planHome({ normal: 1 }, 3, 'normal', 2)).toEqual({ binder: 2, bulk: 0, bumped: [] });
  });

  it('judges each copy against the pocket as the ones before it left it', () => {
    // One free slot: the first copy fits, the other two are no better than what is there.
    expect(planHome({ normal: 2 }, 3, 'normal', 3)).toEqual({ binder: 1, bulk: 2, bumped: [] });
  });

  it('puts a better printing in place of the weakest, which goes to bulk', () => {
    expect(planHome({ normal: 3 }, 3, 'hyperspace', 1)).toEqual({
      binder: 1,
      bulk: 0,
      bumped: ['normal'],
    });
  });

  it('keeps bumping while each copy is still better than the weakest left', () => {
    expect(planHome({ normal: 2, foil: 1 }, 3, 'hyperspace', 3)).toEqual({
      binder: 3,
      bulk: 0,
      bumped: ['normal', 'normal', 'foil'],
    });
  });

  it('sends a copy that is no better than a full pocket to the bulk box', () => {
    expect(planHome({ hyperspace: 3 }, 3, 'normal', 1)).toEqual({ binder: 0, bulk: 1, bumped: [] });
  });

  it('sends everything to bulk when asked', () => {
    expect(planHome({}, 3, 'normal', 2, 'bulk')).toEqual({ binder: 0, bulk: 2, bumped: [] });
  });

  it('plans nothing for no copies', () => {
    expect(planHome({ normal: 3 }, 3, 'foil', 0)).toEqual({ binder: 0, bulk: 0, bumped: [] });
  });

  it('never bumps a kept-out copy: the new copy goes to bulk instead', () => {
    const fixed = { normal: 3 };
    expect(planHome({ normal: 3 }, 3, 'foil', 1, undefined, fixed)).toEqual({
      binder: 0,
      bulk: 1,
      bumped: [],
    });
    // With one movable Normal in the pocket, the Foil takes its place.
    expect(planHome({ normal: 3 }, 3, 'foil', 1, undefined, { normal: 2 })).toEqual({
      binder: 1,
      bulk: 0,
      bumped: ['normal'],
    });
  });
});

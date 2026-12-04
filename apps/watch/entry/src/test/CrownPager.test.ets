import { describe, expect, it } from '@ohos/hypium';
import {
  CROWN_SETTLE_MS,
  CROWN_STEP_DEGREES,
  CrownPager,
} from '../main/ets/features/common/CrownPager';

export default function crownPagerTest() {
  describe('CrownPager', () => {
    it('counts steps turned during a slide from the page being slid to', 0, () => {
      const pager = new CrownPager();
      // The pager still reports page 0 while it slides.
      expect(pager.turn(CROWN_STEP_DEGREES, 0, 0, 3, 1000)).assertEqual(1);
      expect(pager.turn(CROWN_STEP_DEGREES, 0, 0, 3, 1050)).assertEqual(2);
      expect(pager.turn(-CROWN_STEP_DEGREES, 0, 0, 3, 1100)).assertEqual(1);
    });

    it('moves several pages on a fast turn and stops at the ends', 0, () => {
      const pager = new CrownPager();
      expect(pager.turn(CROWN_STEP_DEGREES * 2, 0, 0, 3, 1000)).assertEqual(2);
      expect(pager.turn(CROWN_STEP_DEGREES * 5, 0, 0, 3, 1010)).assertEqual(3);
      expect(pager.turn(CROWN_STEP_DEGREES, 0, 0, 3, 1020)).assertEqual(-1);
    });

    it('adds up small movements and drops a part step on release', 0, () => {
      const pager = new CrownPager();
      expect(pager.turn(CROWN_STEP_DEGREES / 2, 1, 0, 3, 1000)).assertEqual(-1);
      expect(pager.turn(CROWN_STEP_DEGREES / 2, 1, 0, 3, 1010)).assertEqual(2);
      pager.turn(CROWN_STEP_DEGREES / 2, 2, 0, 3, 3000);
      pager.release();
      expect(pager.turn(CROWN_STEP_DEGREES / 2, 2, 0, 3, 3010)).assertEqual(-1);
    });

    it('goes by the reported page once the slide is over or after a swipe', 0, () => {
      const pager = new CrownPager();
      expect(pager.turn(CROWN_STEP_DEGREES, 0, 0, 3, 1000)).assertEqual(1);
      expect(pager.turn(CROWN_STEP_DEGREES, 3, 0, 3, 1000 + CROWN_SETTLE_MS)).assertEqual(-1);
      expect(pager.turn(CROWN_STEP_DEGREES, 0, 0, 3, 5000)).assertEqual(1);
      pager.forget();
      expect(pager.turn(CROWN_STEP_DEGREES, 2, 0, 3, 5010)).assertEqual(3);
    });
  });
}

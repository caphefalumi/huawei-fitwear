import crownPagerTest from './CrownPager.test';
import localUnitTest from './LocalUnit.test';
import repCounterTest from './RepCounter.test';
import secureLinkTest from './SecureLink.test';
import workoutSessionTest from './WorkoutSession.test';

export default function testsuite() {
  localUnitTest();
  workoutSessionTest();
  repCounterTest();
  secureLinkTest();
  crownPagerTest();
}

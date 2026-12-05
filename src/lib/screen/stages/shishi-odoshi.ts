import { SHISHI_DEMO_STAGE } from '../../lab/shishi/stage';
import { defineStage, screenBoard } from './parts';

/** The implemented lab mechanism, with the production phone's launch range. */
export const SHISHI_ODOSHI = defineStage({
	...SHISHI_DEMO_STAGE,
	id: 'shishi-odoshi',
	name: '鹿威しの振り分け盤',
	board: screenBoard()
});

import { useReducer, createContext } from 'react';

import {getDefaultOptimizerInputs, defaultResultColumns} from '../Misc/Optimizer.js';

export const OptimizerStateContext = createContext(null);
export const OptimizerStateDispatchContext = createContext(null);

/***************************************************************************************/

const nestedTargets = ['parts', 'legTypes', 'equipment', 'constraints', 'weights'];

const optimizerStateReducer = (state, action) => {
	const newState = {...state};

	if(nestedTargets.includes(action.target))
		newState[action.target] = {...state[action.target], [action.key]: action.value};
	else
		newState[action.target] = action.value;

	return newState;
}

/***************************************************************************************/

// Besides the search inputs, the state holds the results table layout so that it is
// preserved when switching sections
const initOptimizerState = () => ({
	...getDefaultOptimizerInputs(),
	columnOrder: defaultResultColumns,
	sorting: {key: 'Score', ascend: false}
});

export const OptimizerStateProvider = ({children}) => {
	const [optimizerState, optimizerStateDispatch] = useReducer(
		optimizerStateReducer,
		null,
		initOptimizerState
	);

	return (
		<OptimizerStateContext.Provider value={optimizerState}>
			<OptimizerStateDispatchContext.Provider value={optimizerStateDispatch}>
				{children}
			</OptimizerStateDispatchContext.Provider>
		</OptimizerStateContext.Provider>
	);
}

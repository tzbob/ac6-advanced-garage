import { useReducer, createContext } from 'react';

import { useSearchParams } from 'react-router-dom'

import {getDefaultOptimizerInputs, defaultResultColumns} from '../Misc/Optimizer.js';
import {parseOptimizerQuery} from '../Misc/BuildImportExport.js';

export const OptimizerStateContext = createContext(null);
export const OptimizerStateDispatchContext = createContext(null);

/***************************************************************************************/

const nestedTargets = ['parts', 'legTypes', 'equipment', 'constraints', 'weights'];

const optimizerStateReducer = (state, action) => {
	const newState = {...state};

	if(action.target === 'allInputs')
		// Replaces all the search inputs, e.g. when loading a link
		return {...state, ...action.value};
	else if(nestedTargets.includes(action.target))
		newState[action.target] = {...state[action.target], [action.key]: action.value};
	else
		newState[action.target] = action.value;

	return newState;
}

/***************************************************************************************/

// Besides the search inputs, the state holds the results table layout so that it is
// preserved when switching sections. Inputs are taken from the optimizer link if present
const initOptimizerState = query => ({
	...(query ? parseOptimizerQuery(query) : getDefaultOptimizerInputs()),
	columnOrder: defaultResultColumns,
	sorting: {key: 'Score', ascend: false}
});

export const OptimizerStateProvider = ({children}) => {
	const [searchParams] = useSearchParams();

	const [optimizerState, optimizerStateDispatch] = useReducer(
		optimizerStateReducer,
		searchParams.get('optimizer'),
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

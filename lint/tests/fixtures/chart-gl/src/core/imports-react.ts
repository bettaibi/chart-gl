// expect: no-restricted-imports
// message: React may be imported only in chart-gl/src/react/
import { useState } from 'react';

export const HOOK = useState;

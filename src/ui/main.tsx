import React from 'react';
import {createRoot} from 'react-dom/client';
import {Root} from './App.js';
const root=document.getElementById('app');if(!root)throw new Error('Application mount point is missing.');createRoot(root).render(<Root/>);

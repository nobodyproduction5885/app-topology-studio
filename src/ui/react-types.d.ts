/** Narrow build-time facade for the exact vendored React 18 APIs used by this app.
 * Not a replacement for React or a claim to ship the complete @types/react package. */
declare namespace JSX {interface Element {} interface ElementChildrenAttribute {children:{}} interface IntrinsicAttributes {key?:string|number} interface IntrinsicElements {[element:string]:Record<string,unknown>}}
declare module 'react' {
  export type ReactNode=unknown; export type SetStateAction<T>=T|((previous:T)=>T);export type Dispatch<T>=(value:T)=>void;
  export function useState<T>(initial:T|(()=>T)):[T,Dispatch<SetStateAction<T>>];
  export function useEffect(effect:()=>void|(()=>void),dependencies?:readonly unknown[]):void;
  export function useMemo<T>(factory:()=>T,dependencies:readonly unknown[]):T;
  export function useCallback<T extends (...args:any[])=>any>(callback:T,dependencies:readonly unknown[]):T;
  export function useRef<T>(initial:T):{current:T};
  export function createElement(type:unknown,props:unknown,...children:unknown[]):JSX.Element;
  export const Fragment:unknown;
  export class Component<P={},S={}> {props:P;state:S;setState(partial:Partial<S>):void;constructor(props:P);}
  const React:{createElement:typeof createElement;Fragment:typeof Fragment;Component:typeof Component};export default React;
}
declare module 'react-dom/client' {export function createRoot(container:Element):{render(node:unknown):void;unmount():void}}

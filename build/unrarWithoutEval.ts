import type { Plugin } from 'vite';

/**
 * unrar.wasm's Emscripten/embind glue builds functions from strings
 * (`new Function`), which a Content Security Policy without 'unsafe-eval'
 * blocks. Swap in eval-free equivalents of the two helpers that do it (the
 * same closures Emscripten emits when built with DYNAMIC_EXECUTION=0).
 */
const NAMED_FUNCTION =
  'function createNamedFunction(name,body){name=makeLegalFunctionName(name);return{[name]:function(){"use strict";return body.apply(this,arguments)}}[name]}';

const INVOKER = `function craftInvokerFunction(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc){
var argCount=argTypes.length;
if(argCount<2){throwBindingError("argTypes array size mismatch! Must at least get return value and 'this' types!")}
var isClassMethodFunc=argTypes[1]!==null&&classType!==null;
var needsDestructorStack=false;
for(var i=1;i<argTypes.length;++i){if(argTypes[i]!==null&&argTypes[i].destructorFunction===undefined){needsDestructorStack=true;break}}
var returns=argTypes[0].name!=="void";
var expected=argCount-2;
return createNamedFunction(humanName,function(){
if(arguments.length!==expected){throwBindingError("function "+humanName+" called with "+arguments.length+" arguments, expected "+expected+" args!")}
var destructors=needsDestructorStack?[]:null;
var wired=[cppTargetFunc];
var thisWired;
if(isClassMethodFunc){thisWired=argTypes[1].toWireType(destructors,this);wired.push(thisWired)}
var argsWired=new Array(expected);
for(var i=0;i<expected;++i){argsWired[i]=argTypes[i+2].toWireType(destructors,arguments[i]);wired.push(argsWired[i])}
var rv=cppInvokerFunc.apply(null,wired);
if(needsDestructorStack){runDestructors(destructors)}else{for(var j=isClassMethodFunc?1:2;j<argTypes.length;++j){var param=j===1?thisWired:argsWired[j-2];if(argTypes[j].destructorFunction!==null){argTypes[j].destructorFunction(param)}}}
if(returns){return argTypes[0].fromWireType(rv)}
})}`;

export function patchUnrarGlue(code: string): string {
  const named = /function createNamedFunction\(name,body\)\{name=makeLegalFunctionName\(name\);return new Function\([\s\S]*?\)\(body\)\}/;
  if (!named.test(code)) throw new Error('createNamedFunction not found');
  let out = code.replace(named, NAMED_FUNCTION);
  const start = out.indexOf('function craftInvokerFunction(');
  const endMarker = 'return invokerFunction}';
  const end = out.indexOf(endMarker, start);
  if (start < 0 || end < 0) throw new Error('craftInvokerFunction not found');
  out = out.slice(0, start) + INVOKER + out.slice(end + endMarker.length);
  if (/new Function|new_\(Function/.test(out)) throw new Error('dynamic code generation left in unrar.js');
  return out;
}

export function unrarWithoutEval(): Plugin {
  return {
    name: 'longbox:unrar-without-eval',
    enforce: 'pre',
    transform(code, id) {
      if (!/node-unrar-js[\\/].*unrar\.js$/.test(id)) return null;
      try {
        return { code: patchUnrarGlue(code), map: null };
      } catch (err) {
        this.error(`Could not make unrar.js CSP-safe (${(err as Error).message}); check the node-unrar-js version.`);
      }
    },
  };
}

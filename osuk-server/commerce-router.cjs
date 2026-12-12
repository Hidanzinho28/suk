'use strict';
const bukio=require('./bukiopay-commerce.cjs');
const torviko=require('./torviko-commerce.cjs');
function createService(options={}){
  return {
    prepare:(...args)=>torviko.createService(options).prepare(...args),
    createOrder:(...args)=>torviko.createService(options).createOrder(...args),
    current:token=>bukio.isBukioPayToken(token)?bukio.createService(options).current(token):torviko.createService(options).current(token)
  };
}
module.exports={createService};
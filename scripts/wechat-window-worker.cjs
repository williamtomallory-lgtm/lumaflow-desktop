'use strict'
const path=require('node:path')
const {WindowsDriver}=require(path.resolve(__dirname,'../app/resources/native/win32-local/windows-driver.cjs'))
const actions={get:'wechat-window-status',hide:'wechat-window-hide',restore:'wechat-window-restore'}
const driver=new WindowsDriver('wechat')
;(async()=>{try{const action=actions[process.argv[2]];if(!action)throw Error('窗口操作无效。');const value=await driver.invoke({action});console.log(JSON.stringify(value))}catch(error){console.log(JSON.stringify({ok:false,error:error.message}))}finally{driver.cancelPending()}})()

module.exports=async(page,name='Test Label Set')=>{
 let dialog=page.locator('dialog.labelSetNameDialog');await dialog.first().waitFor({state:'visible'});
 const choice=page.locator('.documentSaveChoice');if(await choice.count()){await choice.getByRole('button',{name:/^(Save|Replace)$/,exact:true}).click();}
 dialog=page.locator('dialog.labelSetNameDialog:not(.documentSaveChoice)');await dialog.waitFor({state:'visible'});const input=dialog.getByRole('textbox');if(!await input.inputValue())await input.fill(name);await dialog.getByRole('button',{name:/^(Save|Print)$/,exact:true}).click();await dialog.waitFor({state:'detached'});
 if(await choice.count())await choice.getByRole('button',{name:'Replace',exact:true}).click();
};

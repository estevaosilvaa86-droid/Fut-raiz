'use strict';
const periodSelect=document.getElementById('period');
const periodButtons=document.querySelectorAll('[data-period]');
function syncPeriod(){for(const b of periodButtons)b.setAttribute('aria-pressed',String(b.dataset.period===periodSelect.value));}
for(const b of periodButtons)b.addEventListener('click',()=>{periodSelect.value=b.dataset.period;syncPeriod();periodSelect.dispatchEvent(new Event('change'));});
periodSelect.addEventListener('change',syncPeriod);syncPeriod();

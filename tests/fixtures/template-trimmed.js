<script>
function openAccordion(trigger, id) { document.getElementById(id).classList.toggle('open'); }
function openAccordionKey(e, trigger, id) { if (e.key === 'Enter') openAccordion(trigger, id); }
const back = document.querySelector('.back-to-top');
back.addEventListener('click', () => window.scrollTo(0, 0));
</script>

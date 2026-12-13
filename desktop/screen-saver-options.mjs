const api = window.orionScreenSaver;
const form = document.querySelector('form');
const image = document.querySelector('#image');
const motion = document.querySelector('#motion');
const tour = motion.querySelector('option[value="tour"]');
const choices = document.querySelector('#choices');
const status = document.querySelector('#status');
const cancel = document.querySelector('#cancel');
const save = document.querySelector('#save');
let options;
let saving = false;

cancel.addEventListener('click', () => window.close());
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !saving) window.close();
});
image.addEventListener('change', updateMotion);
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (saving || !image.value) return;
  setSaving(true);
  try {
    await api.save(options.directory, image.value, motion.value);
    window.close();
  } catch (error) {
    showStatus(error.message, true);
  } finally {
    setSaving(false);
  }
});

try {
  options = await api.options();
  image.replaceChildren(...options.images.map((entry) => new Option(entry.title, entry.id)));
  image.value = options.imageId ?? '';
  motion.value = options.motion;
  updateMotion();
  choices.hidden = !options.images.length;
  save.disabled = choices.hidden;
  showStatus(choices.hidden ? 'Open Stella Drifter to download or import an image for the screen saver.' : '');
  (choices.hidden ? cancel : image).focus();
} catch (error) {
  showStatus(error.message, true);
  cancel.focus();
}

function updateMotion() {
  tour.disabled = !options.images.find((entry) => entry.id === image.value)?.hasTour;
  if (tour.disabled && motion.value === 'tour') motion.value = 'very-slow';
}

function setSaving(next) {
  saving = next;
  image.disabled = motion.disabled = save.disabled = cancel.disabled = next;
}

function showStatus(message, error = false) {
  status.hidden = !message;
  status.textContent = message;
  status.toggleAttribute('data-error', error);
}

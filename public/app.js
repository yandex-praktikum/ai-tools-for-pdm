const $ = selector => document.querySelector(selector);
const dialog = $('dialog');
const input = $('#name');
const zone = {timeZone: 'Europe/Moscow'};
const day = new Intl.DateTimeFormat('ru', {...zone, day:'numeric', month:'long'});
const clock = new Intl.DateTimeFormat('ru', {...zone, hour:'2-digit', minute:'2-digit'});
const calendar = new Intl.DateTimeFormat('sv-SE', zone);
let selection;

function openForm(time, date) {
  selection = {time, date};
  $('#heading').textContent = time ? 'Прогулка в ' + time : 'Отметить кормление';
  $('#error').textContent = '';
  $('#notice').textContent = '';
  input.value = '';
  dialog.showModal();
}

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function render({date, slots, feeding}) {
  const today = new Date(date + 'T12:00:00Z');
  $('#date').textContent = 'Сегодня, ' + day.format(today);
  $('#count').textContent = 'Свободно ' + slots.filter(s => !s.booked_by).length + ' из 5';
  $('#slots').replaceChildren();
  for (const {slot_time: time, booked_by: person} of slots) {
    const row = document.createElement('div');
    row.className = person ? 'row booked' : 'row';
    row.append(element('b', time), element('span', person ? 'Занято' : 'Свободно'));
    if (person) {
      row.append(element('strong', person));
    } else {
      const button = element('button', 'Записаться');
      button.setAttribute('aria-label', 'Записаться на ' + time);
      button.onclick = () => openForm(time, date);
      row.append(button);
    }
    $('#slots').append(row);
  }
  if (feeding) {
    const at = new Date(feeding.fed_at);
    const prefix = calendar.format(at) === date ? 'Сегодня' : day.format(at);
    $('#feeding').replaceChildren(element('b', prefix + ', ' + clock.format(at)), element('p', feeding.employee_name));
  } else {
    $('#feeding').replaceChildren(element('b', 'Пока нет отметок'), element('p', 'Покормили Бориса?'));
  }
  clearTimeout(render.timer);
  render.timer = setTimeout(load, Math.max(1000, Date.parse(date + 'T21:00:00Z') - Date.now() + 500));
}

async function load() {
  try {
    const response = await fetch('/api/today');
    if (!response.ok) throw new Error();
    render(await response.json());
  } catch {
    $('#notice').textContent = 'Не удалось загрузить расписание. Обновите страницу.';
  }
}

$('#feed').onclick = () => openForm();
$('.close').onclick = () => dialog.close();
$('form').onsubmit = async event => {
  event.preventDefault();
  const submit = $('button[type=submit]');
  submit.disabled = true;
  try {
    const {time} = selection;
    const response = await fetch(time ? '/api/walk' : '/api/feed', {
      method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({...selection, name:input.value})
    });
    const data = await response.json();
    if (!data.slots) {
      $('#error').textContent = data.error;
      input.focus();
      return;
    }
    dialog.close();
    render(data);
    const notice = $('#notice');
    notice.textContent = data.error || (time ? 'Запись на ' + time + ' подтверждена.' : 'Кормление отмечено.');
    notice.className = data.error ? 'conflict' : '';
    notice.scrollIntoView({block:'nearest'});
  } catch {
    $('#error').textContent = 'Не удалось получить ответ. Обновите страницу и проверьте запись.';
  } finally {
    submit.disabled = false;
  }
};
load();

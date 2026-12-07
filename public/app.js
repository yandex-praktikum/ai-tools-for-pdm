(function () {
  const dateInput = document.querySelector('#walk-date');
  const calendarButton = document.querySelector('#calendar-button');
  const dateLabel = document.querySelector('#current-date');
  const slotList = document.querySelector('.slot-list');
  const bookingModal = document.querySelector('#booking-modal');
  const bookingForm = document.querySelector('#booking-form');
  const bookingError = document.querySelector('#booking-error');
  const selectedSlotLabel = document.querySelector('#selected-slot');
  const employeeInput = document.querySelector('#employee-name');
  const feedingForm = document.querySelector('#feeding-form');
  const feedingName = document.querySelector('#feeding-name');
  const feedingTime = document.querySelector('#feeding-time');
  let selectedSlot = null;

  calendarButton.addEventListener('click', () => {
    try {
      if (typeof dateInput.showPicker === 'function') {
        dateInput.showPicker();
      } else {
        dateInput.click();
      }
    } catch {
      dateInput.click();
    }
  });

  function formatDate(dateString) {
    return new Intl.DateTimeFormat('ru-RU', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date(`${dateString}T00:00:00`));
  }

  function formatDateTime(dateString) {
    return new Intl.DateTimeFormat('ru-RU', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(dateString));
  }

  async function request(url, options) {
    const response = await fetch(url, options);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.message || 'Не удалось выполнить действие.');
    return payload;
  }

  function renderSlots(slots) {
    for (const slot of slots) {
      const button = slotList.querySelector(`[data-slot="${slot.slotTime}"]`);
      const busy = Boolean(slot.bookedBy);
      button.classList.toggle('slot-button--free', !busy);
      button.classList.toggle('slot-button--busy', busy);
      button.disabled = busy;
      button.querySelector('.slot-status').innerHTML = `<i></i>${busy ? `Занято: ${slot.bookedBy}` : 'Свободно'}`;
    }
  }

  function renderFeeding(feeding) {
    if (!feeding) return;
    feedingName.textContent = feeding.employeeName;
    feedingTime.textContent = `Отмечено ${formatDateTime(feeding.fedAt)}`;
  }

  async function loadState(date) {
    try {
      const state = await request(`api/state?date=${encodeURIComponent(date)}`);
      dateLabel.dateTime = state.date;
      dateLabel.textContent = formatDate(state.date);
      renderSlots(state.slots);
      renderFeeding(state.feeding);
    } catch (error) {
      window.alert(error.message);
    }
  }

  function closeBookingModal() {
    bookingModal.hidden = true;
    bookingForm.reset();
    bookingError.textContent = '';
    selectedSlot = null;
  }

  slotList.addEventListener('click', (event) => {
    const button = event.target.closest('.slot-button--free');
    if (!button) return;
    selectedSlot = button.dataset.slot;
    selectedSlotLabel.textContent = selectedSlot;
    bookingModal.hidden = false;
    employeeInput.focus();
  });

  bookingModal.addEventListener('click', (event) => {
    if (event.target.matches('[data-close-modal]')) closeBookingModal();
  });

  bookingForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    bookingError.textContent = '';
    try {
      await request('api/book', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: dateInput.value,
          slotTime: selectedSlot,
          employeeName: employeeInput.value,
        }),
      });
      closeBookingModal();
      await loadState(dateInput.value);
    } catch (error) {
      bookingError.textContent = error.message;
      await loadState(dateInput.value);
    }
  });

  feedingForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = feedingForm.querySelector('input');
    try {
      const result = await request('api/feed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeName: input.value }),
      });
      renderFeeding(result.feeding);
      feedingForm.reset();
    } catch (error) {
      window.alert(error.message);
    }
  });

  window.borisApp = { loadState };
  loadState(dateInput.value);
})();

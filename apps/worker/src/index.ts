export default {
  fetch() {
    return new Response('Playback is served by your configured media provider.', { status: 410 });
  },
};

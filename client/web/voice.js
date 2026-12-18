// Прослойка VoiceEngine.
//
// Интерфейс (app.js) говорит только с этим классом и ничего не знает о LiveKit.
// Позже здесь появится `MyEngine` с теми же методами — и интерфейс не изменится.
//
// Методы:    join(url, token), leave(), setMicEnabled(on), setDeafened(on),
//            setUserVolume(id, volume)
// События:   onParticipantsChanged(list), onSpeakingChanged(setOfIds), onDisconnected()

import { Room, RoomEvent, Track } from "https://cdn.jsdelivr.net/npm/livekit-client@2.23.0/+esm";

export class LiveKitEngine {
  constructor() {
    this.room = null;
    this.deafened = false;
    this.volumes = new Map(); // id участника → громкость 0..1

    // обработчики событий — интерфейс подставит свои
    this.onParticipantsChanged = () => {};
    this.onSpeakingChanged = () => {};
    this.onDisconnected = () => {};
  }

  async join(url, token) {
    const room = new Room({
      adaptiveStream: true, // не тянуть видео лучше, чем нужно (пригодится для экрана)
      dynacast: true, // не отправлять то, что никто не слушает/смотрит
      audioCaptureDefaults: {
        echoCancellation: true, // эхоподавление
        noiseSuppression: true, // шумоподавление
        autoGainControl: true, // автоуровень громкости
      },
    });
    this.room = room;

    const update = () => this.#emitParticipants();

    room
      // пришёл чужой звук → создаём <audio> и проигрываем
      .on(RoomEvent.TrackSubscribed, (track, _pub, participant) => {
        if (track.kind === Track.Kind.Audio) {
          document.body.appendChild(track.attach());
          this.#applyVolume(participant);
        }
      })
      .on(RoomEvent.TrackUnsubscribed, (track) => {
        track.detach().forEach((el) => el.remove());
      })
      .on(RoomEvent.ParticipantConnected, update)
      .on(RoomEvent.ParticipantDisconnected, update)
      .on(RoomEvent.TrackMuted, update)
      .on(RoomEvent.TrackUnmuted, update)
      .on(RoomEvent.LocalTrackPublished, update)
      .on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
        this.onSpeakingChanged(new Set(speakers.map((p) => p.identity)));
      })
      .on(RoomEvent.Disconnected, () => {
        this.room = null;
        this.onDisconnected();
      });

    await room.connect(url, token);
    await room.localParticipant.setMicrophoneEnabled(true);
    await room.startAudio(); // разрешить воспроизведение звука в браузере
    update();
  }

  async leave() {
    await this.room?.disconnect();
    this.room = null;
  }

  async setMicEnabled(on) {
    await this.room?.localParticipant.setMicrophoneEnabled(on);
    this.#emitParticipants();
  }

  // «Выключить звук» как в Discord: никого не слышим
  setDeafened(on) {
    this.deafened = on;
    this.room?.remoteParticipants.forEach((p) => this.#applyVolume(p));
  }

  setUserVolume(id, volume) {
    this.volumes.set(id, volume);
    const p = this.room?.remoteParticipants.get(id);
    if (p) this.#applyVolume(p);
  }

  getUserVolume(id) {
    return this.volumes.get(id) ?? 1;
  }

  #applyVolume(participant) {
    participant.setVolume(this.deafened ? 0 : this.getUserVolume(participant.identity));
  }

  #emitParticipants() {
    const room = this.room;
    if (!room) return;
    const all = [room.localParticipant, ...room.remoteParticipants.values()];
    this.onParticipantsChanged(
      all.map((p) => ({
        id: p.identity,
        name: p.name || p.identity,
        isLocal: p === room.localParticipant,
        micOn: p.isMicrophoneEnabled,
      })),
    );
  }
}

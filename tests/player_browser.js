// 在断网的空白页运行正式成品。只替换外部接口、解码库和播放动作。
() => {
  const log = window.playback = { video: [], closed: 0, manifests: [], revoked: [], resets: 0, seek: [] };
  window.GM_getValue = () => ({
    activeTab: "mixer", watchingIds: [1], activeVod: {aid:2, cid:3, page:2, title:"demo"},
    notifyAllFollowing:false, notifyDesktop:false, notifySound:false, savedRooms:[],
    autoLevel:true, priorityRoom:"vod", busLimit:true,
  });
  window.GM_setValue = (_, value) => { window.saved = structuredClone(value); };
  window.WebSocket = class { close() {} };
  window.GM_xmlhttpRequest = req => {
    if (req.url !== "https://media.invalid/track" || req.method !== "GET") throw Error("unexpected media");
    req.onload({status:206, response:new ArrayBuffer(1)});
  };
  window.fetch = async (url, options) => {
    if (options?.method === "POST") throw Error("unexpected POST");
    const path = new URL(url).pathname;
    const reply = data => new Response(JSON.stringify({code:0, data}));
    if (path.endsWith("/room_init")) return reply({room_id:1});
    if (path.endsWith("/getRoomPlayInfo")) return reply({playurl_info:{playurl:{stream:[{
      protocol_name:"http_stream", format:[{format_name:"flv", codec:[{
        base_url:"/live", url_info:[{host:"https://media.invalid"}],
      }]}],
    }]}}});
    if (path.endsWith("/view")) return reply({aid:2, cid:3});
    if (path.endsWith("/playurl")) {
      if (new URL(url).searchParams.get("fnval") === "1") {
        await new Promise(resolve => { log.finishFallback = resolve; });
        return reply({durl:[{url:"https://media.invalid/demo.mp4"}]});
      }
      const segment = log.missingIndex ? {} : {Initialization:"0-15",indexRange:"16-47"};
      return reply({dash:{duration:60, video:[{
        id:80, baseUrl:"https://media.invalid/track", SegmentBase:segment,
      }]}});
    }
    return reply({});
  };
  HTMLMediaElement.prototype.play = () => Promise.resolve();
  window.mpegts = {
    Events:{ERROR:"error"},
    createPlayer({hasVideo}) {
      log.video.push(hasVideo);
      return {
        on(){}, attachMediaElement(){}, load(){}, pause(){}, unload(){}, detachMediaElement(){},
        destroy(){ log.closed++; },
      };
    },
  };
  const revoke = URL.revokeObjectURL.bind(URL);
  URL.revokeObjectURL = url => { log.revoked.push(url); revoke(url); };
  function MediaPlayer() {
    const handlers = {};
    return {create:()=>({
      updateSettings(){}, on(name, fn){ handlers[name] = fn; },
      initialize(video, url) { log.manifests.push(url); handlers.ready(); },
      seek(time){ log.seek.push(time); }, reset(){ log.resets++; },
    })};
  }
  MediaPlayer.events = {STREAM_INITIALIZED:"ready", ERROR:"error"};
  window.dashjs = {MediaPlayer, Debug:{LOG_LEVEL_NONE:0}};
}

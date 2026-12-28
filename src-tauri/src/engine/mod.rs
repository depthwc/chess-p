//! Native Stockfish processes, driven over UCI.
//!
//! Each [`Engine`] is a handle to an actor task that owns one child process. The
//! actor runs one search at a time: a new request while one is running becomes the
//! pending search (displacing any older pending one, which resolves as superseded),
//! and the running search is told to stop. When Stockfish answers `bestmove`, the
//! running search resolves and the pending one starts.

pub mod uci;

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::{mpsc, oneshot};
use tokio::time::{Instant, sleep_until, timeout};

use crate::chess::eval::Score;
use uci::{UciMessage, parse_line};

/// At most one streamed update per this interval while a search runs.
const THROTTLE: Duration = Duration::from_millis(100);
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Strength {
    Full,
    /// Stockfish's `Skill Level`, 0–20.
    Skill(u8),
    /// `UCI_LimitStrength` with this `UCI_Elo`.
    Elo(u32),
}

#[derive(Clone, Debug)]
pub struct SearchRequest {
    pub fen: String,
    pub multipv: u32,
    pub depth: Option<u32>,
    pub movetime_ms: Option<u64>,
    pub searchmoves: Vec<String>,
    pub strength: Strength,
}

impl SearchRequest {
    pub fn depth(fen: impl Into<String>, depth: u32, multipv: u32) -> SearchRequest {
        SearchRequest {
            fen: fen.into(),
            multipv,
            depth: Some(depth),
            movetime_ms: None,
            searchmoves: Vec::new(),
            strength: Strength::Full,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EngineLine {
    pub multipv: u32,
    pub depth: u32,
    pub score: Score,
    pub pv: Vec<String>,
}

#[derive(Clone, Debug, Default)]
pub struct RawResult {
    pub fen: String,
    /// Depth reached by the first line.
    pub depth: u32,
    /// Sorted by multipv.
    pub lines: Vec<EngineLine>,
    pub bestmove: Option<String>,
    pub nps: u64,
}

pub type UpdateFn = Box<dyn FnMut(&RawResult) + Send + 'static>;

struct Job {
    req: SearchRequest,
    on_update: Option<UpdateFn>,
    reply: oneshot::Sender<Option<RawResult>>,
    lines: BTreeMap<u32, EngineLine>,
    depth: u32,
    nps: u64,
    cancelled: bool,
}

impl Job {
    fn snapshot(&self, bestmove: Option<String>) -> RawResult {
        // Mid-iteration, the first lines are from the new depth and the rest from the
        // last one, so a move can be listed twice. The newer (lower multipv) entry wins.
        let mut seen = std::collections::HashSet::new();
        let lines = self
            .lines
            .values()
            .filter(|l| l.pv.first().is_none_or(|m| seen.insert(m.clone())))
            .cloned()
            .collect();
        RawResult {
            fen: self.req.fen.clone(),
            depth: self.depth,
            lines,
            bestmove,
            nps: self.nps,
        }
    }

    fn emit(&mut self) {
        let snap = self.snapshot(None);
        if let Some(f) = self.on_update.as_mut() {
            f(&snap);
        }
    }
}

enum EngineCommand {
    Search(Box<Job>),
    Stop,
    Configure { threads: u32, hash_mb: u32 },
}

/// A handle to one running Stockfish process. Cheap to clone.
#[derive(Clone)]
pub struct Engine {
    tx: mpsc::UnboundedSender<EngineCommand>,
    alive: Arc<AtomicBool>,
    name: String,
}

impl Engine {
    /// Starts the process and completes the UCI handshake. The returned [`Child`] is
    /// the caller's to keep (dropping it kills the process).
    pub async fn spawn(path: &Path, threads: u32, hash_mb: u32) -> Result<(Engine, Child), String> {
        let mut cmd = Command::new(path);
        cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
        #[cfg(windows)]
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        let mut child = cmd.spawn().map_err(|e| format!("Could not start Stockfish at {}: {e}", path.display()))?;
        let mut stdin = child.stdin.take().ok_or("Stockfish has no stdin")?;
        let stdout = child.stdout.take().ok_or("Stockfish has no stdout")?;
        let mut lines = BufReader::new(stdout).lines();

        let handshake = async {
            write_line(&mut stdin, "uci").await?;
            let mut name = String::from("Stockfish");
            loop {
                match lines.next_line().await? {
                    None => return Err(std::io::Error::other("Stockfish exited during the handshake")),
                    Some(l) => match parse_line(&l) {
                        UciMessage::IdName(n) => name = n,
                        UciMessage::UciOk => break,
                        _ => {}
                    },
                }
            }
            write_line(&mut stdin, &format!("setoption name Threads value {threads}")).await?;
            write_line(&mut stdin, &format!("setoption name Hash value {hash_mb}")).await?;
            write_line(&mut stdin, "isready").await?;
            loop {
                match lines.next_line().await? {
                    None => return Err(std::io::Error::other("Stockfish exited during the handshake")),
                    Some(l) if parse_line(&l) == UciMessage::ReadyOk => break,
                    Some(_) => {}
                }
            }
            Ok::<String, std::io::Error>(name)
        };
        let name = timeout(HANDSHAKE_TIMEOUT, handshake)
            .await
            .map_err(|_| "Stockfish did not answer the UCI handshake in time".to_string())?
            .map_err(|e| format!("Stockfish handshake failed: {e}"))?;

        let mut options = HashMap::new();
        options.insert("Threads".to_string(), threads.to_string());
        options.insert("Hash".to_string(), hash_mb.to_string());

        let (tx, rx) = mpsc::unbounded_channel();
        let alive = Arc::new(AtomicBool::new(true));
        tokio::spawn(run_actor(stdin, lines, rx, alive.clone(), options));
        Ok((Engine { tx, alive, name }, child))
    }

    pub fn name(&self) -> &str {
        &self.name
    }

    pub fn is_alive(&self) -> bool {
        self.alive.load(Ordering::SeqCst) && !self.tx.is_closed()
    }

    /// Runs a search. Resolves with the final result, or `None` when a later
    /// request or [`Engine::stop`] superseded it.
    pub async fn search(&self, req: SearchRequest, on_update: Option<UpdateFn>) -> Result<Option<RawResult>, String> {
        let (reply, rx) = oneshot::channel();
        let job = Job {
            req,
            on_update,
            reply,
            lines: BTreeMap::new(),
            depth: 0,
            nps: 0,
            cancelled: false,
        };
        self.tx
            .send(EngineCommand::Search(Box::new(job)))
            .map_err(|_| "The Stockfish process has stopped".to_string())?;
        rx.await.map_err(|_| "The Stockfish process stopped during the search".to_string())
    }

    /// Stops the running search (it resolves as `None`) and drops any pending one.
    pub fn stop(&self) {
        let _ = self.tx.send(EngineCommand::Stop);
    }

    /// New Threads/Hash, applied before the next search starts.
    pub fn configure(&self, threads: u32, hash_mb: u32) {
        let _ = self.tx.send(EngineCommand::Configure { threads, hash_mb });
    }
}

async fn write_line(stdin: &mut ChildStdin, line: &str) -> std::io::Result<()> {
    stdin.write_all(line.as_bytes()).await?;
    stdin.write_all(b"\n").await?;
    stdin.flush().await
}

/// `setoption` values already sent, so only changes go to the engine.
struct Options {
    applied: HashMap<String, String>,
}

impl Options {
    async fn set(&mut self, stdin: &mut ChildStdin, name: &str, value: impl ToString) -> std::io::Result<()> {
        let value = value.to_string();
        if self.applied.get(name) == Some(&value) {
            return Ok(());
        }
        write_line(stdin, &format!("setoption name {name} value {value}")).await?;
        self.applied.insert(name.to_string(), value);
        Ok(())
    }
}

async fn start_job(
    stdin: &mut ChildStdin,
    options: &mut Options,
    config: &mut Option<(u32, u32)>,
    job: Box<Job>,
) -> std::io::Result<Box<Job>> {
    if let Some((threads, hash_mb)) = config.take() {
        options.set(stdin, "Threads", threads).await?;
        options.set(stdin, "Hash", hash_mb).await?;
    }
    let req = &job.req;
    options.set(stdin, "MultiPV", req.multipv.max(1)).await?;
    match req.strength {
        Strength::Full => {
            options.set(stdin, "UCI_LimitStrength", "false").await?;
            options.set(stdin, "Skill Level", 20).await?;
        }
        Strength::Skill(level) => {
            options.set(stdin, "UCI_LimitStrength", "false").await?;
            options.set(stdin, "Skill Level", level.min(20)).await?;
        }
        Strength::Elo(elo) => {
            options.set(stdin, "Skill Level", 20).await?;
            options.set(stdin, "UCI_LimitStrength", "true").await?;
            options.set(stdin, "UCI_Elo", elo.clamp(1320, 3190)).await?;
        }
    }
    write_line(stdin, &format!("position fen {}", req.fen)).await?;
    let mut go = String::from("go");
    if let Some(d) = req.depth {
        go.push_str(&format!(" depth {d}"));
    }
    if let Some(t) = req.movetime_ms {
        go.push_str(&format!(" movetime {t}"));
    }
    if req.depth.is_none() && req.movetime_ms.is_none() {
        go.push_str(" depth 20");
    }
    if !req.searchmoves.is_empty() {
        go.push_str(" searchmoves ");
        go.push_str(&req.searchmoves.join(" "));
    }
    write_line(stdin, &go).await?;
    Ok(job)
}

async fn run_actor(
    mut stdin: ChildStdin,
    mut lines: Lines<BufReader<ChildStdout>>,
    mut rx: mpsc::UnboundedReceiver<EngineCommand>,
    alive: Arc<AtomicBool>,
    applied: HashMap<String, String>,
) {
    let mut options = Options { applied };
    let mut config: Option<(u32, u32)> = None;
    let mut current: Option<Box<Job>> = None;
    let mut pending: Option<Box<Job>> = None;
    let mut last_emit = Instant::now();
    let mut dirty = false;

    'actor: loop {
        tokio::select! {
            cmd = rx.recv() => match cmd {
                None => break 'actor,
                Some(EngineCommand::Search(job)) => {
                    if let Some(cur) = current.as_mut() {
                        if let Some(old) = pending.replace(job) {
                            let _ = old.reply.send(None);
                        }
                        if !cur.cancelled {
                            cur.cancelled = true;
                            if write_line(&mut stdin, "stop").await.is_err() {
                                break 'actor;
                            }
                        }
                    } else {
                        match start_job(&mut stdin, &mut options, &mut config, job).await {
                            Ok(job) => {
                                current = Some(job);
                                dirty = false;
                            }
                            Err(_) => break 'actor,
                        }
                    }
                }
                Some(EngineCommand::Stop) => {
                    if let Some(old) = pending.take() {
                        let _ = old.reply.send(None);
                    }
                    if let Some(cur) = current.as_mut()
                        && !cur.cancelled
                    {
                        cur.cancelled = true;
                        if write_line(&mut stdin, "stop").await.is_err() {
                            break 'actor;
                        }
                    }
                }
                Some(EngineCommand::Configure { threads, hash_mb }) => {
                    config = Some((threads, hash_mb));
                    if current.is_none() {
                        let applied = async {
                            options.set(&mut stdin, "Threads", threads).await?;
                            options.set(&mut stdin, "Hash", hash_mb).await
                        };
                        if applied.await.is_err() {
                            break 'actor;
                        }
                        config = None;
                    }
                }
            },
            line = lines.next_line() => {
                let Ok(Some(line)) = line else { break 'actor };
                match parse_line(&line) {
                    UciMessage::Info(info) => {
                        if let Some(cur) = current.as_mut() {
                            if let Some(nps) = info.nps {
                                cur.nps = nps;
                            }
                            if let Some(score) = info.usable_score()
                                && info.multipv <= cur.req.multipv.max(1)
                            {
                                if info.multipv == 1 {
                                    cur.depth = cur.depth.max(info.depth);
                                }
                                cur.lines.insert(
                                    info.multipv,
                                    EngineLine { multipv: info.multipv, depth: info.depth, score, pv: info.pv },
                                );
                                if !cur.cancelled {
                                    if last_emit.elapsed() >= THROTTLE {
                                        cur.emit();
                                        last_emit = Instant::now();
                                        dirty = false;
                                    } else {
                                        dirty = true;
                                    }
                                }
                            }
                        }
                    }
                    UciMessage::BestMove(best) => {
                        dirty = false;
                        if let Some(cur) = current.take() {
                            let result = if cur.cancelled { None } else { Some(cur.snapshot(best)) };
                            let _ = cur.reply.send(result);
                        }
                        if let Some(next) = pending.take() {
                            match start_job(&mut stdin, &mut options, &mut config, next).await {
                                Ok(job) => current = Some(job),
                                Err(_) => break 'actor,
                            }
                        }
                    }
                    _ => {}
                }
            },
            _ = sleep_until(last_emit + THROTTLE), if dirty => {
                dirty = false;
                last_emit = Instant::now();
                if let Some(cur) = current.as_mut()
                    && !cur.cancelled
                {
                    cur.emit();
                }
            }
        }
    }

    alive.store(false, Ordering::SeqCst);
    if let Some(cur) = current.take() {
        let _ = cur.reply.send(None);
    }
    if let Some(p) = pending.take() {
        let _ = p.reply.send(None);
    }
    let _ = write_line(&mut stdin, "quit").await;
}

/// What each engine process is for. Each role gets its own process and settings.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Role {
    /// Every legal move at once: the moves-by-type list, the evaluation bar and the best-move arrow.
    Moves,
    Review,
    /// The move-explanation tree: one search at a time, in order.
    Explore,
}

/// Where the Stockfish binary is, first match wins.
pub fn resolve_engine_path() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("CHESS_P_STOCKFISH").map(PathBuf::from)
        && p.is_file()
    {
        return Some(p);
    }
    let exe_suffix = std::env::consts::EXE_SUFFIX;
    let sidecar = format!("stockfish{exe_suffix}");
    let triple = format!("stockfish-x86_64-pc-windows-msvc{exe_suffix}");
    if let Some(dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)) {
        for name in [&sidecar, &triple] {
            let p = dir.join(name);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    if cfg!(debug_assertions) {
        let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("binaries").join(&triple);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

pub const ENGINE_NOT_FOUND: &str =
    "Stockfish engine not found. Run `npm run fetch-engine` (or set CHESS_P_STOCKFISH to a Stockfish binary) and restart Chess-P.";

/// Owns the engine processes, spawning each role's on first use.
pub struct EngineHub {
    engines: tokio::sync::Mutex<HashMap<Role, Engine>>,
    children: Mutex<Vec<Child>>,
    main_config: Mutex<(u32, u32)>,
    path: Mutex<Option<PathBuf>>,
    logical_cpus: u32,
}

impl Default for EngineHub {
    fn default() -> Self {
        Self::new()
    }
}

impl EngineHub {
    pub fn new() -> EngineHub {
        let logical_cpus = std::thread::available_parallelism().map_or(2, |n| n.get() as u32);
        EngineHub {
            engines: tokio::sync::Mutex::new(HashMap::new()),
            children: Mutex::new(Vec::new()),
            main_config: Mutex::new(((logical_cpus / 2).clamp(2, 8), 256)),
            path: Mutex::new(None),
            logical_cpus,
        }
    }

    pub fn logical_cpus(&self) -> u32 {
        self.logical_cpus
    }

    pub fn main_config(&self) -> (u32, u32) {
        *self.main_config.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn config_for(&self, role: Role) -> (u32, u32) {
        match role {
            Role::Moves => self.main_config(),
            Role::Review => (2, 64),
            Role::Explore => (self.main_config().0, 64),
        }
    }

    pub fn engine_path(&self) -> Result<PathBuf, String> {
        let mut cached = self.path.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(p) = cached.as_ref() {
            return Ok(p.clone());
        }
        let p = resolve_engine_path().ok_or_else(|| ENGINE_NOT_FOUND.to_string())?;
        *cached = Some(p.clone());
        Ok(p)
    }

    /// The engine for `role`, started if it is not running.
    pub async fn get(&self, role: Role) -> Result<Engine, String> {
        let mut engines = self.engines.lock().await;
        if let Some(e) = engines.get(&role)
            && e.is_alive()
        {
            return Ok(e.clone());
        }
        let path = self.engine_path()?;
        let (threads, hash_mb) = self.config_for(role);
        let (engine, child) = Engine::spawn(&path, threads, hash_mb).await?;
        log::info!("started {} for {role:?} ({threads} threads, {hash_mb} MB hash)", engine.name());
        self.children.lock().unwrap_or_else(|e| e.into_inner()).push(child);
        engines.insert(role, engine.clone());
        Ok(engine)
    }

    /// The engine for `role` if it is already running.
    pub async fn running(&self, role: Role) -> Option<Engine> {
        self.engines.lock().await.get(&role).filter(|e| e.is_alive()).cloned()
    }

    pub async fn set_main_config(&self, threads: u32, hash_mb: u32) {
        let threads = threads.clamp(1, self.logical_cpus.max(1));
        let hash_mb = hash_mb.clamp(16, 4096);
        *self.main_config.lock().unwrap_or_else(|e| e.into_inner()) = (threads, hash_mb);
        if let Some(engine) = self.running(Role::Moves).await {
            engine.configure(threads, hash_mb);
        }
    }

    /// Kills every engine process. Called when the app exits.
    pub fn kill_all(&self) {
        let mut children = self.children.lock().unwrap_or_else(|e| e.into_inner());
        for child in children.iter_mut() {
            let _ = child.start_kill();
        }
        children.clear();
    }
}

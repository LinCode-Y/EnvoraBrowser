use crate::*;
use chacha20poly1305::aead::{Aead, AeadCore, KeyInit, OsRng, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use windows_sys::Win32::{Foundation::LocalFree, Security::Cryptography::*};
use zeroize::Zeroizing;

// Only this application's own workspace, under the current Windows user.
// No key or decrypted record is ever sent to a separate process.
pub fn dpapi(input: &[u8], protect: bool) -> Result<Vec<u8>> {
    let src = CRYPT_INTEGER_BLOB {
        cbData: input.len().try_into()?,
        pbData: input.as_ptr().cast_mut(),
    };
    let mut out = CRYPT_INTEGER_BLOB::default();
    let null = std::ptr::null();
    unsafe {
        let ok = if protect {
            CryptProtectData(
                &src,
                null,
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        } else {
            CryptUnprotectData(
                &src,
                std::ptr::null_mut(),
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        if ok == 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        let bytes = std::slice::from_raw_parts_mut(out.pbData, out.cbData as usize);
        let copy = bytes.to_vec();
        bytes.fill(0);
        LocalFree(out.pbData.cast());
        Ok(copy)
    }
}

pub struct Codec(XChaCha20Poly1305);
const MAGIC: &[u8] = b"EVR2";
impl Codec {
    pub fn open(root: &Path, create: bool) -> Result<Self> {
        let path = root.join("workspace.key");
        if !path.try_exists()? {
            ensure!(
                create,
                "缺少 workspace.key，已停止打开工作区，请恢复匹配的密钥文件"
            );
            let key = Zeroizing::new(XChaCha20Poly1305::generate_key(&mut OsRng));
            let mut file = tempfile::NamedTempFile::new_in(root)?;
            file.write_all(&dpapi(key.as_slice(), true)?)?;
            file.as_file().sync_all()?;
            file.persist_noclobber(&path)?;
        }
        let key = Zeroizing::new(
            dpapi(&fs::read(path)?, false).context("请使用创建工作区的 Windows 账户解锁")?,
        );
        Ok(Self(
            XChaCha20Poly1305::new_from_slice(&key).map_err(|_| anyhow!("无效的工作区密钥"))?,
        ))
    }
    pub fn encode(&self, table: &str, id: &str, v: &V) -> Result<Vec<u8>> {
        let nonce = XChaCha20Poly1305::generate_nonce(&mut OsRng);
        let serialized = Zeroizing::new(serde_json::to_vec(v)?);
        let aad = format!("Envora/EVR2/{table}/{id}");
        let data = self
            .0
            .encrypt(
                &nonce,
                Payload {
                    msg: &serialized,
                    aad: aad.as_bytes(),
                },
            )
            .map_err(|_| anyhow!("记录加密失败"))?;
        Ok([MAGIC, nonce.as_slice(), &data].concat())
    }
    pub fn summary(&self, id: &str, data: &[u8]) -> Result<V> {
        #[derive(serde::Deserialize, serde::Serialize)]
        struct Payload {
            row: V,
        }
        #[derive(serde::Deserialize, serde::Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Entry {
            id: String,
            number: i64,
            owner_id: Option<String>,
            deleted_at: Option<String>,
            favorite: Option<bool>,
            runtime: Option<V>,
            payload: Payload,
        }
        let entry: Entry = serde_json::from_slice(&self.plain("environments", id, data)?)?;
        Ok(serde_json::to_value(entry)?)
    }

    pub fn decode(&self, table: &str, id: &str, data: &[u8]) -> Result<V> {
        Ok(serde_json::from_slice(&self.plain(table, id, data)?)?)
    }
    fn plain(&self, table: &str, id: &str, data: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
        ensure!(
            data.len() >= 44 && data.starts_with(MAGIC),
            "不支持的工作区记录格式"
        );
        let aad = format!("Envora/EVR2/{table}/{id}");
        let plain = self
            .0
            .decrypt(
                XNonce::from_slice(&data[4..28]),
                Payload {
                    msg: &data[28..],
                    aad: aad.as_bytes(),
                },
            )
            .map_err(|_| anyhow!("工作区记录验证失败，已停止读取"))?;
        Ok(Zeroizing::new(plain))
    }
}

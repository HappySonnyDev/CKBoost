//! Two one-shot independent Testnet refunds. Every state and funding output is
//! immutable, identified by its audited outpoint. There is no generic owner
//! withdrawal and no client-supplied amount, proof, identity or time.
use ckb_std::{
    ckb_constants::Source::{CellDep as Dep, Input, Output},
    ckb_types::{
        packed::{CellDepVec, OutPoint},
        prelude::*,
    },
    error::SysError,
    high_level::{
        load_cell, load_cell_data, load_cell_data_hash, load_cell_lock_hash, load_cell_type_hash,
        load_script, load_script_hash, load_transaction, load_witness_args,
    },
};

pub const METHOD: &[u8] = b"CKBoostQA.reclaim_unused.v1";
type Hash = [u8; 32];

const fn h(s: &str) -> Hash {
    let bytes = s.as_bytes();
    assert!(bytes.len() == 64);
    let mut result = [0; 32];
    let mut i = 0;
    while i < 64 {
        let v = match bytes[i] {
            b'0'..=b'9' => bytes[i] - b'0',
            b'a'..=b'f' => bytes[i] - b'a' + 10,
            _ => panic!("invalid pin"),
        };
        result[i / 2] = result[i / 2] * 16 + v;
        i += 1;
    }
    result
}

const FUNDING: Hash = h("02d6e4938526bcdc5a692f2f2f8a79373beb76b7e7b7588b34a3861fe0219707");
const OWNER: Hash = h("f3da4d6310b03c2c62f3ce5d6b1573da3432549b7e2faa78d84e4a6e7b245192");
const CAMPAIGN_OWNER: Hash = h("a657c8efa1617d60708dbc7ae0a4937f6dc07b192dbdfb3643f5ac54e5dff6cc");
const QAUDT: Hash = h("b904a80d4e2dd2f27d9a22cf151e33657e1e628ad724821a3f6b12744fe2669e");
const EXTRA: Hash = h("f025052447c81a49730b2feec9afb2cd5bffa08120d0610d32e6fe5905bcbec0");
const XUDT_DEP: Hash = h("bf6fb538763efec2a70a6a3dcb7242787087e1030c4e7d86585bc63a9d337f5f");
const SECP_GROUP: Hash = h("f8de3bb47d055cdf460d93a2a6e1b05f7432f9777c8c474abf4eec1d4aee5d37");
const OMNI_DEP: Hash = h("ec18bf0d857c981c3d1f4e17999b9b90c484b303378e94de1a57b0872f5d4602");
const CKB: u64 = 100_000_000;
const FEE: u64 = 100_000;
const ABSOLUTE_TIMESTAMP: u64 = 0x4000_0000_0000_0000;

struct State {
    tx: Hash,
    type_hash: Hash,
    data_hash: Hash,
}
struct Case {
    campaign: State,
    pool: State,
    end: u64,
    token: bool,
}
const PROTOCOL: State = State {
    tx: h("5b0cb77c856420c24ba84070b9b0baeed5d63a23148c0dc0652e09155de03c88"),
    type_hash: h("4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034"),
    data_hash: h("4bf1ef71a81c3f27d4cb7c590b3ee327678574cc5426b5b1235347ba7309358e"),
};
// R115, tip 23438337. Owner and all deposit sources agree. Each campaign
// has one accepted response, no pending submissions and fully paid rewards.
// Pool data hashes bind the exact concluded, zero-reserve state including
// the claimed winner history. A state replacement invalidates the branch.
const SECTION_4: Case = Case {
    campaign: State {
        tx: h("f2b9bbbf5d19096f53a91675f36d20889cbe18a948ecc139dc11de53359cfd23"),
        type_hash: h("99a236741a9d34dea65b12e347b69d9d0ab75163bf3ba1d4a13afd9d84160a00"),
        data_hash: h("733711aad841d5b6e80a70c9f1dcbef285ceb3e0b6e60429964065b589f1c6b2"),
    },
    pool: State {
        tx: h("e6fd0e455f5e821075cc2b6677d3bbe1d26dd4faa69972d093cea9cc42e246d5"),
        type_hash: h("6d83babf6ce41814313d3844298b61d4a3ab7f489c81120bf9b5a7e019d7a848"),
        data_hash: h("639f1c76e96bb4d5cd6da79d1fcbd9e94cc3a4ea61039534259d9aa7f380b363"),
    },
    end: 1_797_417_180,
    token: false,
};
const SECTION_1: Case = Case {
    campaign: State {
        tx: h("bdd56949e2d2d3acedf2ca56c910ff8639d07ad5db8998b3ac81c0e0893f8046"),
        type_hash: h("9ef463938a99175f2ac483d23ec6e2f9674b575fd8d7d9070a573061a5f882f4"),
        data_hash: h("dd1d2e7eb5a777b8b289d376bd2b80602258fa85efacefaa73a63c7a3d5dc172"),
    },
    pool: State {
        tx: h("5fcdb8551ffd5110c6272d192c52bc33cc6503c4319f63c4b8f47893f54adb9c"),
        type_hash: h("e6590bbe471ec2a4267cacf86ea714c6c0614e5d3d13fa9837b71f219e781aaa"),
        data_hash: h("f61e4d9715f07d7cd72cb52671c662a9eedfba9dab75cff2519766eda9378a68"),
    },
    end: 1_797_385_920,
    token: true,
};

#[repr(i8)]
pub enum Error {
    Syscall = 10,
    Scope,
    Shape,
    Dependency,
    InputSource,
    Time,
    Asset,
    Destination,
    Wallet,
    Fee,
    Witness,
}
impl From<SysError> for Error {
    fn from(_: SysError) -> Self {
        Self::Syscall
    }
}
type Check = Result<(), Error>;

fn at(point: OutPoint, tx: &Hash, index: u32) -> bool {
    point.tx_hash().as_slice() == tx && point.index().as_slice() == index.to_le_bytes()
}
fn dep(deps: &CellDepVec, i: usize, hash: &Hash, group: bool) -> Check {
    let d = deps.get(i).ok_or(Error::Dependency)?;
    if !at(d.out_point(), hash, 0) || d.dep_type().as_slice() != [group as u8] {
        return Err(Error::Dependency);
    }
    Ok(())
}
fn dependencies(deps: CellDepVec, case: &Case) -> Check {
    let wallet = if case.token { 5 } else { 4 };
    // The new deployment outpoint is not known at compilation. Its code
    // TypeID is fixed. The first dependency must be the executing code cell.
    if deps.len() != wallet + 2
        || deps.get(0).ok_or(Error::Dependency)?.dep_type().as_slice() != [0]
        || load_cell_type_hash(0, Dep)? != Some(FUNDING)
        || load_cell_lock_hash(0, Dep)? != OWNER
    {
        return Err(Error::Dependency);
    }
    for (i, pin) in [(1, &PROTOCOL), (2, &case.campaign), (3, &case.pool)] {
        dep(&deps, i, &pin.tx, false)?;
        if load_cell_type_hash(i, Dep)? != Some(pin.type_hash)
            || load_cell_data_hash(i, Dep)? != pin.data_hash
            || load_cell_lock_hash(i, Dep)?
                != if i == 3 {
                    case.pool.type_hash
                } else {
                    CAMPAIGN_OWNER
                }
        {
            return Err(Error::Dependency);
        }
    }
    if case.token {
        dep(&deps, 4, &XUDT_DEP, false)?;
        if load_cell_type_hash(4, Dep)?
            != Some(h(
                "25c29dc317811a6f6f3985a7a9ebc4838bd388d19d0feeecf0bcd60f6c0975bb",
            ))
            || load_cell_data_hash(4, Dep)?
                != h("50bd8d6680b8b9cf98b73f3c08faf8b2a21914311954118ad6609be6e78a1b95")
        {
            return Err(Error::Dependency);
        }
    }
    // Raw dep order is checked before the secp group expands.
    dep(&deps, wallet, &SECP_GROUP, true)?;
    dep(&deps, wallet + 1, &OMNI_DEP, false)
}

pub fn validate() -> Check {
    let script = load_script()?;
    if script.code_hash().as_slice() != FUNDING || script.hash_type().as_slice() != [1] {
        return Err(Error::Scope);
    }
    let case = match script.args().raw_data().as_ref() {
        a if a == SECTION_4.campaign.type_hash => &SECTION_4,
        a if a == SECTION_1.campaign.type_hash => &SECTION_1,
        _ => return Err(Error::Scope),
    };
    let transaction = load_transaction()?;
    let tx = transaction.raw();
    let w = transaction.witnesses();
    let n = if case.token { 2 } else { 1 };
    if tx.version().as_slice() != [0; 4]
        || !tx.header_deps().is_empty()
        || tx.inputs().len() != n + 1
        || tx.outputs().len() != n + 1
        || tx.outputs_data().len() != n + 1
        || w.len() != n + 1
    {
        return Err(Error::Shape);
    }
    dependencies(tx.cell_deps(), case)?;
    let own = load_script_hash()?;
    for i in 0..n {
        let input = tx.inputs().get(i).ok_or(Error::Shape)?;
        let (hash, index) = if i == 0 {
            (&case.campaign.tx, 3)
        } else {
            (&EXTRA, 0)
        };
        if !at(input.previous_output(), hash, index) || load_cell_lock_hash(i, Input)? != own {
            return Err(Error::InputSource);
        }
        if input.since().as_slice() != (ABSOLUTE_TIMESTAMP | case.end).to_le_bytes() {
            return Err(Error::Time);
        }
        let from = load_cell(i, Input)?;
        let to = load_cell(i, Output)?;
        let data = load_cell_data(i, Input)?;
        if from.capacity().as_slice() != (154 * CKB).to_le_bytes()
            || load_cell_type_hash(i, Input)? != case.token.then_some(QAUDT)
            || (case.token && data.as_slice() != 100u128.to_le_bytes())
            || (!case.token && !data.is_empty())
        {
            return Err(Error::Asset);
        }
        if load_cell_lock_hash(i, Output)? != OWNER
            || from.type_() != to.type_()
            || from.capacity() != to.capacity()
            || data != load_cell_data(i, Output)?
        {
            return Err(Error::Destination);
        }
        if i > 0 && !w.get(i).ok_or(Error::Witness)?.raw_data().is_empty() {
            return Err(Error::Witness);
        }
    }
    // This exact owner lock is OmniLock Ethereum with no optional ACP mode.
    // Its separate input lock group must execute. This script does not
    // authorize signatures by inspecting the contents of the witness.
    let payer = load_cell(n, Input)?;
    let change = load_cell(n, Output)?;
    if load_cell_lock_hash(n, Input)? != OWNER
        || change.lock() != payer.lock()
        || tx.inputs().get(n).ok_or(Error::Shape)?.since().as_slice() != [0; 8]
        || payer.type_().to_opt().is_some()
        || change.type_().to_opt().is_some()
        || !load_cell_data(n, Input)?.is_empty()
        || !load_cell_data(n, Output)?.is_empty()
    {
        return Err(Error::Wallet);
    }
    let input_capacity: u64 = payer.capacity().unpack();
    let output_capacity: u64 = change.capacity().unpack();
    if input_capacity.checked_sub(FEE) != Some(output_capacity) || output_capacity < 63 * CKB {
        return Err(Error::Fee);
    }
    let witness = load_witness_args(n, Input)?;
    if witness.lock().to_opt().map(|b| b.raw_data().len()) != Some(85)
        || witness.input_type().to_opt().is_some()
        || witness.output_type().to_opt().is_some()
    {
        return Err(Error::Witness);
    }
    Ok(())
}

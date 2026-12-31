#![cfg(feature = "vm-tests")]
use ckb_testtool::{
    builtin::ALWAYS_SUCCESS,
    ckb_types::{
        bytes::Bytes,
        core::{ScriptHashType, TransactionBuilder, TransactionView},
        packed::{CellInput, CellOutput, Script, Transaction},
        prelude::*,
    },
    context::Context,
};

const ELF: &str = "target/riscv64imac-unknown-none-elf/release/ckboost-qa-udt-faucet-lock";
const CKB: u64 = 100_000_000;
type Cell = (CellOutput, Bytes);

fn decode(s: &str) -> Bytes {
    assert_eq!(s.len() % 2, 0);
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
        .collect::<Vec<_>>()
        .into()
}

// Exercise the real network xUDT binary alongside the unmodified faucet ELF.
// Only the claimant's wallet lock is replaced by ALWAYS_SUCCESS.
fn install_qaudt(ctx: &mut Context, owner: &Script) -> Script {
    let fixture =
        include_str!("../../../dapp/lib/revamp/__tests__/fixtures/qa-udt-official-code.json");
    let raw = fixture
        .split_once("\"transactionHex\": \"0x")
        .unwrap()
        .1
        .split('"')
        .next()
        .unwrap();
    let tx = Transaction::from_slice(&decode(raw)).unwrap().raw();
    let code = ctx.create_cell(
        tx.outputs().get(0).unwrap(),
        tx.outputs_data().get(0).unwrap().raw_data(),
    );
    let token = ctx
        .build_script(&code, owner.calc_script_hash().as_bytes())
        .unwrap();
    assert_eq!(
        token.calc_script_hash().as_slice(),
        decode("b904a80d4e2dd2f27d9a22cf151e33657e1e628ad724821a3f6b12744fe2669e")
    );
    token
}

fn native(lock: &Script, capacity: u64) -> Cell {
    (
        CellOutput::new_builder()
            .lock(lock.clone())
            .capacity((capacity * CKB).pack())
            .build(),
        Bytes::new(),
    )
}

fn token(lock: &Script, typ: &Script, amount: u128) -> Cell {
    (
        native(lock, 155)
            .0
            .as_builder()
            .type_(Some(typ.clone()).pack())
            .build(),
        amount.to_le_bytes().to_vec().into(),
    )
}

struct Claim {
    ctx: Context,
    inputs: Vec<Cell>,
    outputs: Vec<Cell>,
}

impl Claim {
    fn new(amount: u128) -> Self {
        let mut ctx = Context::default();
        let code = ctx.deploy_cell(std::fs::read(ELF).expect("run ./build.sh first").into());
        let faucet = ctx
            .build_script_with_hash_type(&code, ScriptHashType::Data2, Bytes::new())
            .unwrap();
        let always = ctx.deploy_cell(ALWAYS_SUCCESS.clone());
        let wallet = ctx.build_script(&always, Bytes::from(vec![7; 20])).unwrap();
        let owner = Script::new_builder()
            .code_hash(
                ckb_testtool::ckb_types::packed::Byte32::from_slice(&decode(
                    "f329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb",
                ))
                .unwrap(),
            )
            .hash_type(ScriptHashType::Type.into())
            .args(decode("1270de01d042a23bfab1dc06375138b48ea03d006900").pack())
            .build();
        let qaudt = install_qaudt(&mut ctx, &owner);
        let last = if amount == 25 {
            native(&owner, 155)
        } else {
            token(&faucet, &qaudt, amount.saturating_sub(25))
        };
        Self {
            ctx,
            inputs: vec![native(&wallet, 256), token(&faucet, &qaudt, amount)],
            outputs: vec![token(&wallet, &qaudt, 25), native(&wallet, 100), last],
        }
    }

    fn tx(&mut self) -> TransactionView {
        let inputs = self
            .inputs
            .iter()
            .map(|(out, data)| {
                CellInput::new_builder()
                    .previous_output(self.ctx.create_cell(out.clone(), data.clone()))
                    .build()
            })
            .collect::<Vec<_>>();
        let tx = TransactionBuilder::default()
            .inputs(inputs)
            .outputs(self.outputs.iter().map(|x| x.0.clone()).collect::<Vec<_>>())
            .outputs_data(self.outputs.iter().map(|x| x.1.pack()).collect::<Vec<_>>())
            .build();
        self.ctx.complete_tx(tx)
    }

    fn accept(mut self) {
        let tx = self.tx();
        self.ctx
            .verify_tx(&tx, 20_000_000)
            .expect("claim must pass");
    }

    fn reject(mut self) {
        let tx = self.tx();
        self.ctx.verify_tx(&tx, 20_000_000).unwrap_err();
    }
}

#[test]
fn first_intermediate_and_last_claim() {
    for amount in [800, 775, 50, 25] {
        Claim::new(amount).accept();
    }
}

fn redirect(cell: &mut Cell, lock: Script) {
    cell.0 = cell.0.clone().as_builder().lock(lock).build();
}

fn other_wallet(c: &Claim) -> Script {
    c.inputs[0]
        .0
        .lock()
        .as_builder()
        .args(Bytes::from(vec![9; 20]).pack())
        .build()
}

#[test]
fn no_change_and_multiple_plain_inputs() {
    for amount in [800, 25] {
        let mut c = Claim::new(amount);
        c.outputs.remove(1);
        c.inputs[0].0 = c.inputs[0]
            .0
            .clone()
            .as_builder()
            .capacity((155 * CKB + 5000).pack())
            .build();
        c.accept();
    }
    let mut c = Claim::new(50);
    for _ in 1..16 {
        c.inputs.insert(0, c.inputs[0].clone());
    }
    c.accept();
}

#[test]
fn wallet_inputs_must_authenticate_one_recipient() {
    let mut c = Claim::new(800);
    c.inputs.remove(0);
    c.reject();
    let mut c = Claim::new(800);
    c.inputs.insert(0, native(&other_wallet(&c), 100));
    c.reject();
    let mut c = Claim::new(800);
    c.inputs[0].1 = Bytes::from_static(&[1]);
    c.reject();
    let mut c = Claim::new(800);
    c.inputs[0] = c.outputs[0].clone();
    c.reject();
    let mut c = Claim::new(800);
    for _ in 1..17 {
        c.inputs.insert(0, c.inputs[0].clone());
    }
    c.reject();
}

#[test]
fn single_pool_input_only_at_the_end() {
    let mut c = Claim::new(800);
    c.inputs.swap(0, 1);
    c.reject();
    let mut c = Claim::new(800);
    c.inputs.push(c.inputs[1].clone());
    c.reject();
    let mut c = Claim::new(800);
    c.inputs.push(c.inputs[0].clone());
    c.reject();
}

#[test]
fn rejects_empty_wrong_or_noncanonical_deposits() {
    for amount in [0, 1, 24, 26, 60, 825, u128::MAX] {
        Claim::new(amount).reject();
    }
    let mut c = Claim::new(800);
    c.inputs[1].1 = Bytes::from(vec![0; 17]);
    c.reject();
    let mut c = Claim::new(800);
    c.inputs[1].1 = Bytes::from(vec![0; 15]);
    c.reject();
    let mut c = Claim::new(800);
    c.inputs[1].0 = c.inputs[1]
        .0
        .clone()
        .as_builder()
        .type_(None::<Script>.pack())
        .build();
    c.reject();
    let mut c = Claim::new(800);
    let lock = c.inputs[1]
        .0
        .lock()
        .as_builder()
        .args(Bytes::from_static(&[1]).pack())
        .build();
    redirect(&mut c.inputs[1], lock.clone());
    redirect(&mut c.outputs[2], lock);
    c.reject();
}

#[test]
fn cannot_redirect_payout_change_or_remainder() {
    for i in 0..3 {
        let mut c = Claim::new(800);
        let other = other_wallet(&c);
        redirect(&mut c.outputs[i], other);
        c.reject();
    }
    let mut c = Claim::new(800);
    c.outputs[1].1 = Bytes::from_static(&[1]);
    c.reject();
    let mut c = Claim::new(800);
    c.outputs.insert(1, c.outputs[1].clone());
    c.reject();
}

#[test]
fn checks_exact_token_amount_even_with_balanced_totals() {
    for amount in [0u128, 24, 26, 50, 800] {
        let mut c = Claim::new(800);
        c.outputs[0].1 = amount.to_le_bytes().to_vec().into();
        c.outputs[2].1 = (800 - amount).to_le_bytes().to_vec().into();
        c.reject();
    }
    let mut c = Claim::new(800);
    c.outputs[2].1 = 750u128.to_le_bytes().to_vec().into();
    c.reject();
    let mut c = Claim::new(800);
    c.outputs[0].0 = c.outputs[0]
        .0
        .clone()
        .as_builder()
        .type_(None::<Script>.pack())
        .build();
    c.reject();
}

#[test]
fn protects_faucet_capacity_and_the_final_refund() {
    for amount in [25, 800] {
        let mut c = Claim::new(amount);
        c.inputs[1].0 = c.inputs[1]
            .0
            .clone()
            .as_builder()
            .capacity((156 * CKB).pack())
            .build();
        c.reject();
        let mut c = Claim::new(amount);
        c.outputs[2].0 = c.outputs[2]
            .0
            .clone()
            .as_builder()
            .capacity((154 * CKB).pack())
            .build();
        c.reject();
    }
    let mut c = Claim::new(25);
    c.outputs[2] = native(&c.inputs[0].0.lock(), 155);
    c.reject();
    let mut c = Claim::new(25);
    c.outputs[2].1 = Bytes::from_static(&[1]);
    c.reject();
    let mut c = Claim::new(25);
    c.outputs.pop();
    c.reject();
}

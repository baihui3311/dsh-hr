// 六域档案附件识别(银行/证书/体检/奖惩/培训/技能):字段抽取 → 行匹配 → 附件随行挂接
// 独立文件避免 ai.ts 编码损坏问题;parse endpoint 复用 ai.ts 的 chatExtract 或独立实现
import { Router } from 'express';
import { ok, wrap } from '../db.js';
import { getSetting, modelReady } from './ai.js';
export const infosetParseRouter = Router();
const CONF = {
    education: {
        label: '教育经历',
        system: '从毕业证书/学位证书文本提取字段,只输出 JSON(键:毕业学校/专业/起始日期/结束日期/学历/学位/备注,学历取值如 博士/硕士/本科/大专/专科,日期 YYYY-MM-DD,缺失键省略),不要输出其他内容。',
        heuristic: (text) => {
            const f = {};
            const pick = (re) => { const m = re.exec(text); return m ? m[1].trim() : null; };
            const school = pick(/([一-龥]{4,16}(?:大学|学院|学校|专科学校))/);
            if (school)
                f['毕业学校'] = school;
            const major = pick(/(?:专业|系)[:：]?\s*([一-龥]{2,12})/);
            if (major)
                f['专业'] = major;
            const deg = pick(/(博士|硕士|MBA|本科|大专|专科|中专|高中)/);
            if (deg)
                f['学历'] = deg;
            const dates = [...text.matchAll(/(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})/g)].map(m => `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`);
            if (dates.length >= 1)
                f['起始日期'] = dates[0];
            if (dates.length >= 2)
                f['结束日期'] = dates[dates.length - 1];
            if (/学位/.test(text)) {
                const d = pick(/(学士|硕士|博士)学位?/);
                if (d)
                    f['学位'] = d;
            }
            return f;
        },
    },
    work: {
        label: '工作经历',
        system: '从工作证明/离职证明文本提取字段,只输出 JSON(键:工作单位/部门/职位/起始日期/结束日期/备注,日期 YYYY-MM-DD,缺失键省略),不要输出其他内容。',
        heuristic: (text) => {
            const f = {};
            const pick = (re) => { const m = re.exec(text); return m ? m[1].trim() : null; };
            const unit = pick(/([一-龥A-Za-z0-9]{4,24}(?:公司|集团|厂|有限公司|事务所|研究院))/);
            if (unit)
                f['工作单位'] = unit;
            const dept = pick(/(?:部门|所在部门)[:：]?\s*([一-龥]{2,12})/);
            if (dept)
                f['部门'] = dept;
            const pos = pick(/(?:职位|岗位|曾任)[:：]?\s*([一-龥]{2,12})/);
            if (pos)
                f['职位'] = pos;
            const dates = [...text.matchAll(/(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})/g)].map(m => `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`);
            if (dates.length >= 1)
                f['起始日期'] = dates[0];
            if (dates.length >= 2)
                f['结束日期'] = dates[dates.length - 1];
            return f;
        },
    },
    family: {
        label: '家庭关系',
        system: '从户口本/亲属关系材料文本提取家庭成员字段,只输出 JSON(键:姓名/与本人关系/出生日期/工作单位/职务/电话/备注,与本人关系取值如 父子/母女/夫妻,日期 YYYY-MM-DD,缺失键省略),不要输出其他内容。',
        heuristic: (text) => {
            const f = {};
            const pick = (re) => { const m = re.exec(text); return m ? m[1].trim() : null; };
            const nm = pick(/(?:姓名|户主|成员)[:：]?\s*([一-龥]{2,4})/);
            if (nm)
                f['姓名'] = nm;
            const rel = pick(/([一-龥]{1,3}(?:子|女|父|母|妻|夫))|(?:关系)[:：]?\s*([一-龥]{2,4})/);
            if (rel)
                f['与本人关系'] = (rel[1] || rel[2] || '').trim();
            const birth = pick(/(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})/);
            if (birth)
                f['出生日期'] = `${birth[1]}-${birth[2].padStart(2, '0')}-${birth[3].padStart(2, '0')}`;
            const unit = pick(/([一-龥A-Za-z0-9]{4,24}(?:公司|集团|厂|单位))/);
            if (unit)
                f['工作单位'] = unit;
            const phone = pick(/(1[3-9]\d{9})/);
            if (phone)
                f['电话'] = phone;
            return f;
        },
    },
    bankinfos: {
        label: '银行信息',
        system: '从银行卡/开户证明文本提取字段,只输出 JSON(键:银行名称/银行卡号/开户行/备注,缺失键省略),不要输出其他内容。',
        heuristic: (text) => {
            const f = {};
            const pick = (re) => { const m = re.exec(text); return m ? m[1].trim() : null; };
            const bank = pick(/([\u4e00-\u9fa5]{2,12}(?:银行|分行|支行))/);
            if (bank)
                f['银行名称'] = bank;
            const card = pick(/(\d{10,25})/);
            if (card)
                f['银行卡号'] = card;
            const branch = pick(/(?:开户行|支行)[:：]?\s*([\u4e00-\u9fa5]{2,20})/);
            if (branch)
                f['开户行'] = branch;
            return f;
        },
    },
    certificates: {
        label: '证书信息',
        system: '从证书文本提取字段,只输出 JSON(键:证书名称/证书号/签发日/到期日/签发机关/备注,日期 YYYY-MM-DD,缺失键省略),不要输出其他内容。',
        heuristic: (text) => {
            const f = {};
            const pick = (re) => { const m = re.exec(text); return m ? m[1].trim() : null; };
            const cn = pick(/([\u4e00-\u9fa5A-Za-z0-9\s]{2,30}(?:证书|资格证|合格证))/);
            if (cn)
                f['证书名称'] = cn.trim();
            const no = pick(/(?:证书编号|编号|证号)[:：]?\s*([A-Za-z0-9-]{4,30})/);
            if (no)
                f['证书号'] = no;
            const auth = pick(/(?:签发机关|发证机关)[:：]?\s*([\u4e00-\u9fa5]{2,30})/);
            if (auth)
                f['签发机关'] = auth;
            const dates = [...text.matchAll(/(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})/g)].map(m => `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`);
            if (dates.length >= 1)
                f['签发日'] = dates[0];
            if (dates.length >= 2)
                f['到期日'] = dates[dates.length - 1];
            return f;
        },
    },
    exams: {
        label: '体检信息',
        system: '从体检报告文本提取字段,只输出 JSON(键:体检日期/医院/结论/备注,日期 YYYY-MM-DD,缺失键省略),不要输出其他内容。',
        heuristic: (text) => {
            const f = {};
            const pick = (re) => { const m = re.exec(text); return m ? m[1].trim() : null; };
            const hosp = pick(/([\u4e00-\u9fa5]{2,20}(?:医院|体检中心))/);
            if (hosp)
                f['医院'] = hosp;
            const date = pick(/(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})/);
            if (date)
                f['体检日期'] = `${date[1]}-${date[2].padStart(2, '0')}-${date[3].padStart(2, '0')}`;
            const result = pick(/(?:体检结论|结论|结果)[:：]?\s*([\u4e00-\u9fa5A-Za-z0-9]{2,20})/);
            if (result)
                f['结论'] = result;
            return f;
        },
    },
    rewards: {
        label: '奖惩信息',
        system: '从奖惩通知文本提取字段,只输出 JSON(键:奖惩类型/日期/事由/批准单位/备注,奖惩类型取值 奖励 或 惩处,日期 YYYY-MM-DD,缺失键省略),不要输出其他内容。',
        heuristic: (text) => {
            const f = {};
            const pick = (re) => { const m = re.exec(text); return m ? m[1].trim() : null; };
            if (/奖励|表彰|嘉奖/.test(text))
                f['奖惩类型'] = '奖励';
            else if (/惩处|处分|处罚/.test(text))
                f['奖惩类型'] = '惩处';
            const reason = pick(/(?:事由|原因|因为|鉴于)[:：]?\s*([\u4e00-\u9fa5A-Za-z0-9\s]{2,40})/);
            if (reason)
                f['事由'] = reason.trim();
            const date = pick(/(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})/);
            if (date)
                f['日期'] = `${date[1]}-${date[2].padStart(2, '0')}-${date[3].padStart(2, '0')}`;
            return f;
        },
    },
    trainings: {
        label: '培训信息',
        system: '从培训证书/培训记录文本提取字段,只输出 JSON(键:培训名称/机构/结果/开始/结束/备注,日期 YYYY-MM-DD,缺失键省略),不要输出其他内容。',
        heuristic: (text) => {
            const f = {};
            const pick = (re) => { const m = re.exec(text); return m ? m[1].trim() : null; };
            const tn = pick(/(?:培训名称|培训|参加了)[:：]?\s*([\u4e00-\u9fa5A-Za-z0-9\s]{2,30})/);
            if (tn)
                f['培训名称'] = tn.trim();
            const org = pick(/(?:机构|培训单位|主办)[:：]?\s*([\u4e00-\u9fa5]{2,20})/);
            if (org)
                f['机构'] = org;
            const dates = [...text.matchAll(/(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})/g)].map(m => `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`);
            if (dates.length >= 1)
                f['开始'] = dates[0];
            if (dates.length >= 2)
                f['结束'] = dates[dates.length - 1];
            return f;
        },
    },
    skills: {
        label: '技能信息',
        system: '从技能证书/技能描述文本提取字段,只输出 JSON(键:技能名称/熟练度/备注,缺失键省略),不要输出其他内容。',
        heuristic: (text) => {
            const f = {};
            const pick = (re) => { const m = re.exec(text); return m ? m[1].trim() : null; };
            const skill = pick(/(?:技能|擅长|熟练掌握)[:：]?\s*([\u4e00-\u9fa5A-Za-z0-9+#\s]{2,30})/);
            if (skill)
                f['技能名称'] = skill.trim();
            const level = pick(/(精通|熟练|掌握|了解|初级|中级|高级|专家)/);
            if (level)
                f['熟练度'] = level;
            return f;
        },
    },
};
infosetParseRouter.post('/parse', wrap(async (req, res) => {
    const b = req.body;
    const kind = String(b.kind || '');
    const conf = CONF[kind];
    if (!conf) {
        ok(res, { error: `不支持类型 ${kind}` });
        return;
    }
    const buf = Buffer.from(b.bytesB64 || '', 'base64');
    let text = buf.toString('utf-8').replace(/\u0000/g, '');
    let warn = null;
    if ((b.fileName || '').toLowerCase().endsWith('.docx'))
        warn = 'docx 解析二期支持,请另存为 txt 后重新上传';
    let fields = modelReady() && !warn ? await chatExtract(conf.system, text) : null;
    if (!fields || !Object.keys(fields).length) {
        fields = conf.heuristic(text);
    }
    ok(res, { fields, warn: warn ?? (Object.keys(fields).length ? null : '未提取到字段') });
}));
async function chatExtract(system, text) {
    const s0 = getSetting();
    if (!modelReady())
        return null;
    try {
        const r = await fetch(String(s0.base_url).replace(/\/$/, '') + '/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s0.api_key}` },
            body: JSON.stringify({
                model: s0.model, temperature: 0,
                messages: [
                    { role: 'system', content: system },
                    { role: 'user', content: text.slice(0, 6000) },
                ],
            }),
        });
        if (!r.ok)
            return null;
        const j = await r.json();
        const raw = j.choices?.[0]?.message?.content ?? '';
        const m = /\{[\s\S]*\}/.exec(raw);
        if (!m)
            return null;
        return JSON.parse(m[0]);
    }
    catch {
        return null;
    }
}
